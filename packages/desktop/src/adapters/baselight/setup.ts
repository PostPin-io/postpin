// Sets Baselight up for PostPin and finds the running application.
//
// Only Baselight's own FLAPI server, inside the application, knows the open scene; the flapid
// daemon on port 1984 that FLAPI clients normally connect to only reaches the database. Baselight
// starts the scripts in its scripts folder with FLAPI_PORT set to that server, so PostPin installs
// postpin_baselight.py there; on every Baselight start it writes the port into postpin.json
// next to the user's FLAPI token. PostPin connects to that port with the token.
//
// Tried with Baselight LOOK 7.0.3 on macOS: the app serves FLAPI on 1985 (flapid on 1984 returns
// no current scene) and its script host loads *.py from /Library/Application Support/FilmLight/
// scripts, ~/Library/Application Support/FilmLight/scripts and the app's own scripts folder.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { parseAnnouncement, type Announcement } from "./convert";
import SCRIPT from "./postpin_baselight.py";

const run = promisify(execFile);

export class BaselightError extends Error {}

export const SCRIPT_NAME = "postpin_baselight.py";

/** Folder the application loads its scripts from; BASELIGHT_SCRIPTS_DIR overrides it */
export function scriptsDir(): string {
	if (process.env.BASELIGHT_SCRIPTS_DIR) return process.env.BASELIGHT_SCRIPTS_DIR;
	if (process.platform === "darwin") return "/Library/Application Support/FilmLight/scripts";
	return "/usr/fl/scripts";
}

/** FilmLight's per-user folder, which holds the FLAPI token and PostPin's postpin.json */
export function userDir(): string {
	if (process.platform === "darwin") {
		return path.join(os.homedir(), "Library/Preferences/FilmLight");
	}
	return path.join(os.homedir(), ".filmlight");
}

/** The user's FLAPI token: FLAPI_TOKEN, else the token file FilmLight's own clients read */
export async function readToken(): Promise<string | null> {
	if (process.env.FLAPI_TOKEN) return process.env.FLAPI_TOKEN;
	const file = path.join(userDir(), "flapi-token");
	if (!existsSync(file)) return null;
	const token = (await readFile(file, "utf8")).split("\n")[0]?.trim();
	return token || null;
}

/** Writes the script into Baselight's scripts folder, unless it's there unchanged */
export async function installScript(): Promise<"installed" | "unchanged"> {
	const dir = scriptsDir();
	const file = path.join(dir, SCRIPT_NAME);
	const current = existsSync(file) ? await readFile(file, "utf8") : null;
	if (current === SCRIPT) return "unchanged";
	try {
		await mkdir(dir, { recursive: true });
		await writeFile(file, SCRIPT, "utf8");
	} catch (err) {
		const code = (err as NodeJS.ErrnoException).code;
		if (code === "EACCES" || code === "EPERM") {
			throw new BaselightError(
				`PostPin can't write its script into ${dir}. Copy ${SCRIPT_NAME} there by hand or make the folder writable, then restart Baselight.`,
			);
		}
		throw err;
	}
	return "installed";
}

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		// EPERM: it runs, as another user
		return (err as NodeJS.ErrnoException).code === "EPERM";
	}
}

async function isBaselightRunning(): Promise<boolean> {
	try {
		// the application binary is called "Baselight", "BaselightLOOK", "Daylight" etc. plus a version
		const { stdout } = await run("pgrep", [
			"-f",
			"-i",
			"(baselight|daylight)[^/]*\\.app/Contents/MacOS/|/usr/fl/(baselight|daylight)",
		]);
		return stdout.trim().length > 0;
	} catch {
		return false;
	}
}

/**
 * Where the running Baselight's FLAPI server listens. Installs the script on the way; when
 * Baselight runs without it (started before PostPin installed it), asks for a restart.
 */
export async function findApplication(): Promise<Announcement> {
	if (process.env.BASELIGHT_FLAPI_PORT) {
		const port = Number(process.env.BASELIGHT_FLAPI_PORT);
		if (Number.isInteger(port) && port > 0) return { port, pid: null };
	}
	const installed = await installScript();
	const file = path.join(userDir(), "postpin.json");
	const announcement = existsSync(file)
		? parseAnnouncement(await readFile(file, "utf8").catch(() => ""))
		: null;
	if (announcement && (announcement.pid === null || isAlive(announcement.pid))) {
		return announcement;
	}
	if (!(await isBaselightRunning())) throw new BaselightError("Baselight is not running");
	throw new BaselightError(
		installed === "installed"
			? "PostPin has set Baselight up. Quit Baselight and start it again."
			: "Baselight hasn't loaded PostPin's script. Quit Baselight and start it again, or reload the scripts (Views > Scripts > Reload Scripts).",
	);
}
