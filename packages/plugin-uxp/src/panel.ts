// UXP panel: runs the bridges against the host app and hosts the plugin-core UI in a webview
import type { NleBridge } from "@postpin-io/plugin-core/bridge";
import { getServerUrl } from "./auth";
import { setPluginConfig, type PluginConfig } from "./config";
import { createHostBridge } from "./hostBridge";
import { uxp } from "./host";
import { setupMenu } from "./menu";
import { createNetBridge } from "./net";
import { createRpcServer, parseMessage } from "./rpc";
import { loadTranscodeBridge } from "./transcode";

// set by the plugin's vite.config.ts
declare const DEV: boolean;
declare const BUILD_TIME: string;

// Which build runs, from where and against which server. The UXP Developer Tool loads the
// manifest path it was given, which isn't necessarily the checkout being built.
async function logStartup(appName: string) {
	const [folder, serverUrl] = await Promise.all([
		uxp.storage.localFileSystem.getPluginFolder(),
		getServerUrl(),
	]);
	console.log(
		`[PostPin] ${DEV ? "development" : "production"} build from ` +
			// not defined while a `pnpm dev` started before it was added runs
			`${typeof BUILD_TIME === "string" ? BUILD_TIME : "unknown, restart pnpm dev"}\n` +
			`  plugin folder: ${folder.nativePath}\n` +
			`  server: ${serverUrl}\n` +
			`  ${appName} ${uxp.host.version}, UXP ${uxp.versions.uxp}`,
	);
}

/** Starts the panel: `createNle` makes the bridge to the host app once the config is set */
export function startPanel(config: PluginConfig, createNle: () => NleBridge) {
	setPluginConfig(config);
	logStartup(config.appName).catch((error) =>
		console.error("[PostPin] startup log failed:", error),
	);

	setupMenu(config.appName);

	const nle = createNle();
	const host = createHostBridge();
	// probe/transcode/removeFile join the host bridge once the native addon has loaded
	const transcodeReady = loadTranscodeBridge().then((bridge) => {
		if (bridge) Object.assign(host, bridge);
		console.log(
			`[PostPin] review versions are encoded ${bridge ? `in ${config.appName}` : "by the server"}`,
		);
	});
	// The webview asks which of the host's optional functions exist: its proxy answers every name
	const features = {
		hostFeatures: async () => {
			await transcodeReady;
			return Object.keys(host).filter(
				(name) => typeof (host as unknown as Record<string, unknown>)[name] === "function",
			);
		},
	};

	const webview = document.createElement("webview") as HTMLElement & {
		postMessage(message: unknown, targetOrigin?: string): void;
	};
	webview.setAttribute("src", "./ui/index.html");
	if (DEV) webview.setAttribute("uxpAllowInspector", "true");
	webview.style.width = "100%";
	webview.style.height = "100%";
	webview.addEventListener("loaderror", (e: any) =>
		console.error("[webview] loaderror", e.url, e.code, e.message),
	);
	document.getElementById("app")!.appendChild(webview);

	const handle = createRpcServer({ nle, host, net: createNetBridge(), features }, (msg) =>
		webview.postMessage(msg, "*"),
	);
	window.addEventListener("message", (event: MessageEvent) => {
		const msg = parseMessage(event.data);
		if (msg) void handle(msg);
	});
}
