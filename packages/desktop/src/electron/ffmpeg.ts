import { app } from "electron";
import path from "node:path";

/** Where the build puts the bundled ffmpeg and ffprobe (`pnpm run ffmpeg`) */
export const bundledFfmpegDir = () =>
	app.isPackaged
		? path.join(process.resourcesPath, "bin")
		: path.join(__dirname, "../bin", OS_DIR[process.platform] ?? process.platform);

// electron-builder's ${os}, which fetch.mjs's bin/{os} follows
const OS_DIR: Partial<Record<NodeJS.Platform, string>> = {
	darwin: "mac",
	win32: "win",
	linux: "linux",
};
