// NOTE: Follow the security guide while implementing the app https://www.electronjs.org/docs/tutorial/security

import { createWindow, exposeHostBridge, exposeNleBridge } from "@postpin-io/plugin-electron/main";
import { app, BrowserWindow, dialog } from "electron";
import path from "path";
import { ADAPTERS, createSwitchBridge, getSelectedHost } from "../adapters";
import { DesktopAPI, type UploadRequest } from "../ipc/browser/PostPinDesktop";
import { bundledFfmpegDir } from "./ffmpeg";
import { restoreSelectedHost, selectAndSaveHost } from "./hostSelection";
import { exposeUpdater } from "./updater";
import { LINK_SCHEME, linkInArgs, parseUploadLink } from "./uploadLink";
import { createDesktopWorker } from "./worker";

declare const DEV_SERVER_URL: string;
declare const DEFAULT_SERVER_URL: string;

const CLIENT_ID = "io.postpin.desktop";

const ICON_PATH = path.join(__dirname, "icon.png");

// Created once: on macOS the window can be closed and reopened while the app keeps running
const nle = createSwitchBridge();
let worker: ReturnType<typeof createDesktopWorker> | null = null;

// postpin://upload links from the web app. The window may not listen yet (the link started the
// app), so the request waits here until the window takes it.
let mainWindow: BrowserWindow | null = null;
let notifyUploadRequest: ((request: UploadRequest) => void) | null = null;
let pendingUploadRequest: UploadRequest | null = null;
function handleLink(link: string | undefined) {
	const request = parseUploadLink(link);
	if (!request) return;
	pendingUploadRequest = request;
	if (!mainWindow || mainWindow.isDestroyed()) {
		if (app.isReady()) openWindow();
		return;
	}
	if (mainWindow.isMinimized()) mainWindow.restore();
	mainWindow.focus();
	notifyUploadRequest?.(request);
}

const VIDEO_EXTENSIONS = ["mov", "mp4", "m4v", "mxf", "mkv", "avi", "webm", "mts", "m2ts", "mpg"];

function openWindow() {
	const win = createWindow({
		title: "PostPin Desktop",
		iconPath: ICON_PATH,
		preloadPath: path.join(__dirname, "preload.cjs"),
		devServerUrl: DEV_SERVER_URL,
		url: path.join(__dirname, "ui/index.html"),
	});
	mainWindow = win;
	win.on("closed", () => {
		if (mainWindow === win) mainWindow = null;
	});

	exposeHostBridge(win, {
		clientId: CLIENT_ID,
		defaultServerUrl: DEFAULT_SERVER_URL,
		ffmpegDir: bundledFfmpegDir(),
	});
	exposeNleBridge(win, nle);
	exposeUpdater(win);
	worker?.expose(win);
	const desktop = DesktopAPI.for(win.webContents).setImplementation({
		listHosts: () => ADAPTERS.map(({ id, name }) => ({ id, name })),
		getSelectedHost: () => getSelectedHost() ?? "",
		selectHost: (id) => {
			selectAndSaveHost(id);
			return true;
		},
		pickVideoFiles: async () => {
			const { canceled, filePaths } = await dialog.showOpenDialog(win, {
				title: "Upload videos to PostPin",
				properties: ["openFile", "multiSelections"],
				filters: [
					{ name: "Videos", extensions: VIDEO_EXTENSIONS },
					{ name: "All files", extensions: ["*"] },
				],
			});
			return canceled ? [] : filePaths;
		},
		takeUploadRequest: () => {
			const request = pendingUploadRequest;
			pendingUploadRequest = null;
			return request;
		},
	});
	notifyUploadRequest = (request) => desktop.dispatchUploadRequested(request);
}

// One app at a time: a link opened while it runs arrives as "second-instance" (Windows, Linux) or
// "open-url" (macOS, registered before ready so a link that starts the app isn't lost)
const isFirstInstance = app.requestSingleInstanceLock();
if (!isFirstInstance) app.quit();
if (process.defaultApp && process.argv[1]) {
	// development: electron runs the app's script, the link must start both
	app.setAsDefaultProtocolClient(LINK_SCHEME, process.execPath, [path.resolve(process.argv[1])]);
} else {
	app.setAsDefaultProtocolClient(LINK_SCHEME);
}
app.on("open-url", (event, url) => {
	event.preventDefault();
	handleLink(url);
});
app.on("second-instance", (_event, argv) => {
	const link = linkInArgs(argv);
	if (link) handleLink(link);
	else if (mainWindow) {
		if (mainWindow.isMinimized()) mainWindow.restore();
		mainWindow.focus();
	} else if (app.isReady()) openWindow();
});
// a link that started the app (Windows, Linux)
pendingUploadRequest = parseUploadLink(linkInArgs(process.argv));

app.whenReady().then(() => {
	if (!isFirstInstance) return;
	if (process.platform === "darwin" && !app.isPackaged) app.dock?.setIcon(ICON_PATH);
	restoreSelectedHost();
	// keeps working with the window closed (macOS), like the app itself
	worker = createDesktopWorker({
		clientId: CLIENT_ID,
		defaultServerUrl: DEFAULT_SERVER_URL,
		ffmpegDir: bundledFfmpegDir(),
	});
	void worker.start();
	openWindow();
	// No update check here: the UI checks once the server's API version is known (autoUpdate.ts in
	// plugin-core), and a downloaded update installs when the app quits (see updater.ts)
});

app.on("window-all-closed", () => {
	if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
	if (BrowserWindow.getAllWindows().length === 0) openWindow();
});
