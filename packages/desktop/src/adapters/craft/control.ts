// The desktop control channel of ArtCraft apps (FilmCraft, EffectCraft; docs/control-protocol.md
// in their repos): JSON lines over TCP on loopback, `{id, method, params}` in, `{id, ok, result |
// error}` out. FilmCraft also wants a token in every request, EffectCraft has none.
//
// The apps only open the channel when they were started with `--control <port>` (FilmCraft also
// wants the token in its environment), and they have no setting or port file for it. So PostPin
// starts the app itself on a free port (and with a fresh token) and remembers both for later runs.
// <APP>_CONTROL_PORT and <APP>_CONTROL_TOKEN in PostPin's own environment override that (for
// development, when both apps are started from one shell).

import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import Store from "electron-store";

const run = promisify(execFile);

const REQUEST_TIMEOUT_MS = 60_000;
const LAUNCH_TIMEOUT_MS = 30_000;

export interface CraftApp {
	/** as shown in messages: "FilmCraft" */
	name: string;
	/** executable on Windows and Linux, electron-store file name: "filmcraft" */
	slug: string;
	/** macOS bundle id, to find the app with Spotlight */
	bundleId: string;
	/** prefix of the environment variables: FILMCRAFT → FILMCRAFT_APP, FILMCRAFT_CONTROL_PORT, … */
	envPrefix: string;
	/** the app wants <envPrefix>_CONTROL_TOKEN in its environment and in every request */
	token: boolean;
	/** a cheap engine command that answers once a project is loaded */
	probe: string;
	/** the error class the app's adapter throws, so messages show up as the app's */
	error: new (message: string) => Error;
}

interface Endpoint {
	port: number;
	/** empty for apps without a token */
	token: string;
}

interface Pending {
	resolve: (value: unknown) => void;
	reject: (err: Error) => void;
	timer: NodeJS.Timeout;
}

class Connection {
	private buffer = "";
	private nextId = 1;
	private pending = new Map<number, Pending>();
	closed = false;

	private constructor(
		private app: CraftApp,
		private socket: net.Socket,
		private token: string,
	) {
		socket.setEncoding("utf8");
		socket.on("data", (chunk: string) => this.onData(chunk));
		socket.on("close", () => this.fail(new app.error(`The connection to ${app.name} closed`)));
		socket.on("error", (err) => this.fail(err));
	}

	static open(app: CraftApp, { port, token }: Endpoint): Promise<Connection> {
		return new Promise((resolve, reject) => {
			const socket = net.connect({ host: "127.0.0.1", port });
			const onError = (err: Error) => {
				socket.destroy();
				reject(err);
			};
			socket.once("error", onError);
			socket.once("connect", () => {
				socket.off("error", onError);
				resolve(new Connection(app, socket, token));
			});
		});
	}

	request(method: string, params?: unknown): Promise<unknown> {
		if (this.closed) return Promise.reject(new this.app.error(`Not connected to ${this.app.name}`));
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new this.app.error(`${this.app.name} didn't answer ${method} in time`));
			}, REQUEST_TIMEOUT_MS);
			this.pending.set(id, { resolve, reject, timer });
			// EffectCraft rejects keys it doesn't know, so the token is only sent where it's wanted
			const request = this.token
				? { id, token: this.token, method, params }
				: { id, method, params };
			this.socket.write(`${JSON.stringify(request)}\n`);
		});
	}

	close() {
		this.socket.destroy();
	}

	private onData(chunk: string) {
		this.buffer += chunk;
		let newline: number;
		while ((newline = this.buffer.indexOf("\n")) >= 0) {
			const line = this.buffer.slice(0, newline).trim();
			this.buffer = this.buffer.slice(newline + 1);
			if (line) this.onLine(line);
		}
	}

	private onLine(line: string) {
		let reply: { id?: number; ok?: boolean; result?: unknown; error?: unknown };
		try {
			reply = JSON.parse(line);
		} catch {
			return;
		}
		// errors that close the connection (a bad token or request) come without our id
		const id = typeof reply.id === "number" ? reply.id : [...this.pending.keys()][0];
		const pending = id === undefined ? undefined : this.pending.get(id);
		if (!pending) return;
		this.pending.delete(id!);
		clearTimeout(pending.timer);
		if (reply.ok) pending.resolve(reply.result);
		else {
			pending.reject(
				new this.app.error(`${this.app.name}: ${String(reply.error ?? "unknown error")}`),
			);
		}
	}

	private fail(err: Error) {
		this.closed = true;
		for (const pending of this.pending.values()) {
			clearTimeout(pending.timer);
			pending.reject(err.constructor === this.app.error ? err : new this.app.error(err.message));
		}
		this.pending.clear();
	}
}

/** Runs engine commands (`engine.execute`) in the app, starting it with remote control if needed */
export function createCraftControl(app: CraftApp) {
	const store = new Store<{ endpoint?: Endpoint }>({ name: app.slug });

	/** The app's executable, null when it isn't installed where we look */
	async function findExecutable(): Promise<string | null> {
		const fromEnv = process.env[`${app.envPrefix}_APP`];
		if (fromEnv) return fromEnv;
		if (process.platform === "darwin") {
			const candidates = [
				`/Applications/${app.name}.app`,
				path.join(os.homedir(), `Applications/${app.name}.app`),
			];
			try {
				const { stdout } = await run("mdfind", [`kMDItemCFBundleIdentifier == "${app.bundleId}"`]);
				candidates.push(...stdout.split("\n").filter((line) => line.endsWith(".app")));
			} catch {
				// Spotlight off, the fixed paths remain
			}
			for (const bundle of candidates) {
				if (!existsSync(bundle)) continue;
				let name = app.slug;
				try {
					const { stdout } = await run("defaults", [
						"read",
						path.join(bundle, "Contents/Info"),
						"CFBundleExecutable",
					]);
					name = stdout.trim() || name;
				} catch {
					// keep the default name
				}
				const executable = path.join(bundle, "Contents/MacOS", name);
				if (existsSync(executable)) return executable;
			}
			return null;
		}
		if (process.platform === "win32") {
			const local = process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData/Local");
			const executable = path.join(local, `Programs/ArtCraft/${app.name}/${app.slug}.exe`);
			return existsSync(executable) ? executable : null;
		}
		// a package's, or the snap's (FilmCraft ships as a snap)
		for (const dir of ["/usr/bin", "/usr/local/bin", "/snap/bin"]) {
			const executable = path.join(dir, app.slug);
			if (existsSync(executable)) return executable;
		}
		return null;
	}

	async function isRunning(executable: string): Promise<boolean> {
		const name = path.basename(executable);
		try {
			if (process.platform === "win32") {
				const { stdout } = await run("tasklist", ["/FI", `IMAGENAME eq ${name}`, "/NH"]);
				return stdout.toLowerCase().includes(name.toLowerCase());
			}
			await run("pgrep", ["-x", name]);
			return true;
		} catch {
			return false;
		}
	}

	// A token goes through the environment only, never the command line
	async function launch(executable: string): Promise<Endpoint> {
		const endpoint = {
			port: await freePort(),
			token: app.token ? randomBytes(32).toString("hex") : "",
		};
		const env = { ...process.env };
		if (app.token) env[`${app.envPrefix}_CONTROL_TOKEN`] = endpoint.token;
		// --control wins over the variable anyway, but a stale one shouldn't confuse anybody
		delete env[`${app.envPrefix}_CONTROL_PORT`];
		const child = spawn(executable, ["--control", String(endpoint.port)], {
			detached: true,
			stdio: "ignore",
			env,
		});
		child.unref();
		store.set("endpoint", endpoint);
		return endpoint;
	}

	async function waitForConnection(endpoint: Endpoint): Promise<Connection> {
		const deadline = Date.now() + LAUNCH_TIMEOUT_MS;
		for (;;) {
			try {
				return await verified(endpoint);
			} catch (err) {
				if (Date.now() > deadline) throw err;
				await new Promise((resolve) => setTimeout(resolve, 500));
			}
		}
	}

	/** A connection the app answers on (and whose token it accepted) */
	async function verified(endpoint: Endpoint): Promise<Connection> {
		const deadline = Date.now() + LAUNCH_TIMEOUT_MS;
		for (;;) {
			const connection = await Connection.open(app, endpoint);
			try {
				await connection.request("engine.execute", { command: app.probe, params: {} });
				return connection;
			} catch (err) {
				connection.close();
				// FilmCraft answers this while it loads, with the listener already open
				const starting = err instanceof Error && err.message.includes("still starting");
				if (!starting || Date.now() > deadline) throw err;
				await new Promise((resolve) => setTimeout(resolve, 500));
			}
		}
	}

	function envEndpoint(): Endpoint | null {
		const port = Number(process.env[`${app.envPrefix}_CONTROL_PORT`]);
		const token = process.env[`${app.envPrefix}_CONTROL_TOKEN`] ?? "";
		if (!Number.isInteger(port) || port <= 0) return null;
		if (app.token && !token) return null;
		return { port, token: app.token ? token : "" };
	}

	async function connect(): Promise<Connection> {
		const fromEnv = envEndpoint();
		if (fromEnv) return verified(fromEnv);

		const saved = store.get("endpoint");
		if (saved) {
			try {
				return await verified({ port: saved.port, token: app.token ? saved.token : "" });
			} catch {
				// The app quit or was started without PostPin since
			}
		}

		const executable = await findExecutable();
		if (!executable) {
			throw new app.error(
				`${app.name} isn't installed. Install it from getartcraft.com, or set ${app.envPrefix}_APP to its executable.`,
			);
		}
		if (await isRunning(executable)) {
			throw new app.error(
				`${app.name} is running without remote control. Quit ${app.name}, then PostPin starts it with remote control.`,
			);
		}
		return waitForConnection(await launch(executable));
	}

	let connection: Connection | null = null;
	// Concurrent first calls share one connect (and so one launch)
	let connecting: Promise<Connection> | null = null;

	async function getConnection(): Promise<Connection> {
		if (connection && !connection.closed) return connection;
		connecting ??= connect()
			.then((opened) => (connection = opened))
			.finally(() => {
				connecting = null;
			});
		return connecting;
	}

	return {
		/** Runs an engine command (`engine.execute`) and returns its result */
		async execute<T = unknown>(command: string, params: object = {}): Promise<T> {
			const conn = await getConnection();
			return (await conn.request("engine.execute", { command, params })) as T;
		},
	};
}

function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = net.createServer();
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address() as net.AddressInfo;
			server.close(() => resolve(port));
		});
	});
}
