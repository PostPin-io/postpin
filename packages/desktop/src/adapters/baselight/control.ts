// FLAPI client for the FLAPI server inside the running Baselight (see setup.ts). FLAPI is
// JSON-RPC 2.0 over a WebSocket (doc/flapi/json.html): a "connect" message with user name and
// token first, then calls of "Class.method" with named params. Calls on an object carry its id as
// "target"; objects come back as { _handle: "Scene", _id: 12 } and are released with "forget".
// Message shapes follow FilmLight's own Node.js client (share/flapi/nodejs/flapi/index.js,
// Baselight LOOK 7.0.3).
//
// Uses the ws package, not Node's built-in WebSocket: the built-in one sends its header names in
// lower case, and the FLAPI server inside Baselight (WebSocket++ 0.8.2, LOOK 7.0.3) then accepts
// the upgrade but never answers when the request has "host" instead of "Host". flapid on port 1984
// doesn't mind.

import os from "node:os";
import WebSocket from "ws";
import { BaselightError, findApplication, readToken } from "./setup";

export { BaselightError };

const CONNECT_TIMEOUT_MS = 10_000;
const CALL_TIMEOUT_MS = 30_000;

/** An object on the FLAPI server */
export interface Handle {
	_handle: string;
	_id: number;
}

export const isHandle = (value: unknown): value is Handle =>
	!!value &&
	typeof value === "object" &&
	typeof (value as Handle)._handle === "string" &&
	typeof (value as Handle)._id === "number";

interface Pending {
	resolve: (value: unknown) => void;
	reject: (err: Error) => void;
	timer: NodeJS.Timeout;
}

function errorText(error: unknown): string {
	if (typeof error === "string") return error;
	if (error && typeof error === "object" && "message" in error) return String(error.message);
	return JSON.stringify(error);
}

export class Connection {
	private nextId = 1;
	private pending = new Map<number, Pending>();
	closed = false;

	private constructor(private socket: WebSocket) {
		socket.on("message", (data, isBinary) => {
			if (!isBinary) this.onMessage(data.toString());
		});
		socket.on("close", () => this.fail(new BaselightError("The connection to Baselight closed")));
		socket.on("error", () => this.fail(new BaselightError("The connection to Baselight failed")));
	}

	static async open(port: number): Promise<Connection> {
		const socket = await new Promise<WebSocket>((resolve, reject) => {
			const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
			const timer = setTimeout(() => {
				ws.close();
				reject(new BaselightError("Baselight doesn't answer"));
			}, CONNECT_TIMEOUT_MS);
			ws.once("open", () => {
				clearTimeout(timer);
				resolve(ws);
			});
			ws.once("error", () => {
				clearTimeout(timer);
				reject(new BaselightError("Baselight is not running"));
			});
		});
		const connection = new Connection(socket);
		const result = await connection
			.send({
				method: "connect",
				username: os.userInfo().username,
				password: null,
				token: await readToken(),
			})
			.catch((err: Error) => {
				connection.close();
				throw new BaselightError(`Baselight didn't let PostPin in: ${err.message}`);
			});
		if (result !== 1 && result !== true) {
			connection.close();
			throw new BaselightError(
				"Baselight didn't let PostPin in. Check that your FLAPI token exists (fl-setup-flapi-token).",
			);
		}
		return connection;
	}

	/** Calls a static method (target null) or a method of `target` */
	call<T = unknown>(method: string, params: object = {}, target: Handle | null = null): Promise<T> {
		return this.send({ method, target: target?._id ?? null, params }) as Promise<T>;
	}

	/** Releases an object on the server */
	forget(handle: Handle) {
		if (this.closed) return;
		this.socket.send(JSON.stringify({ jsonrpc: "2.0", method: "forget", target: handle._id }));
	}

	close() {
		this.closed = true;
		this.socket.close();
	}

	private send(message: object): Promise<unknown> {
		if (this.closed) return Promise.reject(new BaselightError("Not connected to Baselight"));
		const id = this.nextId++;
		const method = (message as { method: string }).method;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new BaselightError(`Baselight didn't answer ${method} in time`));
			}, CALL_TIMEOUT_MS);
			this.pending.set(id, { resolve, reject, timer });
			this.socket.send(JSON.stringify({ jsonrpc: "2.0", id, ...message }));
		});
	}

	private onMessage(data: unknown) {
		if (typeof data !== "string") return;
		let reply: { id?: number; method?: string; result?: unknown; error?: unknown };
		try {
			reply = JSON.parse(data);
		} catch {
			return;
		}
		// signals, PostPin subscribes to none
		if (reply.method === "signal" || typeof reply.id !== "number") return;
		const pending = this.pending.get(reply.id);
		if (!pending) return;
		this.pending.delete(reply.id);
		clearTimeout(pending.timer);
		if (reply.error !== undefined && reply.error !== null) {
			pending.reject(new BaselightError(`Baselight: ${errorText(reply.error)}`));
		} else {
			pending.resolve(reply.result);
		}
	}

	private fail(err: Error) {
		this.closed = true;
		for (const pending of this.pending.values()) {
			clearTimeout(pending.timer);
			pending.reject(err);
		}
		this.pending.clear();
	}
}

let connection: Connection | null = null;
// Concurrent first calls share one connect
let connecting: Promise<Connection> | null = null;

export function getConnection(): Promise<Connection> {
	if (connection && !connection.closed) return Promise.resolve(connection);
	connecting ??= findApplication()
		.then(({ port }) => Connection.open(port))
		.then((opened) => (connection = opened))
		.finally(() => {
			connecting = null;
		});
	return connecting;
}

/**
 * Runs `work` with the open connection and releases every object handed to `track` afterwards.
 * FLAPI keeps objects until they're forgotten or the connection closes, and PostPin's connection
 * stays open.
 */
export async function withObjects<T>(
	work: (conn: Connection, track: <H extends Handle | null>(handle: H) => H) => Promise<T>,
): Promise<T> {
	const conn = await getConnection();
	// by id: FLAPI hands out the same id again for an object the client already holds
	const handles = new Map<number, Handle>();
	try {
		return await work(conn, (handle) => {
			if (handle) handles.set(handle._id, handle);
			return handle;
		});
	} finally {
		for (const handle of handles.values()) conn.forget(handle);
	}
}
