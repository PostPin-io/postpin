import { app } from "electron";
import path from "node:path";

/** Where the build puts the bundled ffmpeg and ffprobe (`pnpm run ffmpeg`) */
export const bundledFfmpegDir = () =>
	app.isPackaged
		? path.join(process.resourcesPath, "bin")
		: path.join(__dirname, "../bin", process.platform === "darwin" ? "mac" : "win");
