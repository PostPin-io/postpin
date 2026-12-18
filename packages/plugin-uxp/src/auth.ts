import type { LoginCode } from "@postpin-io/plugin-core/bridge";
import { createDeviceLogin } from "@postpin-io/plugin-core/deviceLogin";
import { pluginConfig } from "./config";
import { os, uxp } from "./host";
import { createStore, deleteSecret, getSecret, setSecret } from "./store";

declare const DEFAULT_SERVER_URL: string;

const TOKEN_KEY = "postpin-token";

// serverUrl is only stored for a self-hosted server, see plugin-electron's auth.ts
const store = createStore<{ serverUrl?: string }>("auth.json", {});

export const getDefaultServerUrl = () => DEFAULT_SERVER_URL;
export async function getServerUrl() {
	return (await store.read()).serverUrl ?? DEFAULT_SERVER_URL;
}

async function setServerUrl(serverUrl: string) {
	// clear token on server change
	if (serverUrl !== (await getServerUrl())) await deleteSecret(TOKEN_KEY);
	await store.update({ serverUrl: serverUrl === DEFAULT_SERVER_URL ? undefined : serverUrl });
}

// shown on the approval page and in the profile's session list
function deviceName() {
	try {
		return String(os.hostname()).replace(/\.local$/, "") || pluginConfig().appName;
	} catch {
		return pluginConfig().appName;
	}
}

async function authFetch(
	path: string,
	body?: unknown,
	login?: { serverUrl: string; signal?: AbortSignal },
) {
	// Device requests belong to the attempted server, never send a previous server's token.
	const token = login ? null : await getSecret(TOKEN_KEY);
	const serverUrl = login?.serverUrl ?? (await getServerUrl());
	return fetch(`${serverUrl}/api/auth${path}`, {
		...(login?.signal && { signal: login.signal }),
		method: body === undefined ? "GET" : "POST",
		headers: {
			"Content-Type": "application/json",
			"x-device-name": deviceName(),
			...(token ? { Authorization: `Bearer ${token}` } : {}),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});
}

const device = createDeviceLogin();
export const cancelLogin = device.cancelLogin;

export async function login(url: string, onCode: (code: LoginCode) => void) {
	const serverUrl = url.trim().replace(/\/+$/, "") || DEFAULT_SERVER_URL;
	const clientId = pluginConfig().clientId;
	const token = await device.login({
		onCode,
		openBrowser: (url) => uxp.shell.openExternal(url),
		requestCode: async (signal) => {
			const res = await authFetch("/device/code", { client_id: clientId }, { serverUrl, signal });
			if (!res.ok) throw new Error(`Login failed (${res.status}): ${await res.text()}`);
			return res.json();
		},
		requestToken: async (deviceCode, signal) => {
			const res = await authFetch(
				"/device/token",
				{
					grant_type: "urn:ietf:params:oauth:grant-type:device_code",
					device_code: deviceCode,
					client_id: clientId,
				},
				{ serverUrl, signal },
			);
			return res.json().catch(() => ({}));
		},
	});
	if (!token) return false;
	await setServerUrl(serverUrl);
	await setSecret(TOKEN_KEY, token);
	return true;
}

export async function getSession() {
	if (!(await getSecret(TOKEN_KEY))) return null;
	const res = await authFetch("/get-session");
	return res.ok ? await res.json() : null;
}

export async function logout() {
	await authFetch("/sign-out", {}).catch(() => {});
	await deleteSecret(TOKEN_KEY);
}

export const getToken = () => getSecret(TOKEN_KEY);
