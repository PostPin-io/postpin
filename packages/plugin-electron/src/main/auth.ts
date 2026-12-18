import type { LoginCode } from "@postpin-io/plugin-core/bridge";
import { createDeviceLogin } from "@postpin-io/plugin-core/deviceLogin";
import { createAuthClient } from "better-auth/client";
import { deviceAuthorizationClient } from "better-auth/client/plugins";
import { shell } from "electron";
import { hostname } from "node:os";
import Store from "electron-store";

export interface AuthOptions {
	// device client id, must be listed in DEVICE_CLIENTS on the server
	clientId: string;
	// hosted server of this build, used when the user picks the hosted option
	defaultServerUrl: string;
}

// shown on the approval page and in the profile's session list so the user knows which machine this is
const deviceHeaders = () => ({ "x-device-name": hostname().replace(/\.local$/, "") });

export function createAuth({ clientId, defaultServerUrl }: AuthOptions) {
	// serverUrl is only stored for a self-hosted server. The hosted one isn't, so it always follows
	// this build's default: a dev build's localhost doesn't stick to a release build sharing the
	// store, and a changed default reaches everyone.
	const store = new Store<{ token?: string; serverUrl?: string }>({ name: "auth" });
	// earlier versions stored the default as well
	if (store.get("serverUrl") === defaultServerUrl) store.delete("serverUrl");

	const getServerUrl = () => store.get("serverUrl") ?? defaultServerUrl;

	function setServerUrl(serverUrl: string) {
		// clear token on server change
		if (serverUrl !== getServerUrl()) store.delete("token");
		if (serverUrl === defaultServerUrl) store.delete("serverUrl");
		else store.set("serverUrl", serverUrl);
	}

	const getAuthClient = (baseURL = getServerUrl()) =>
		createAuthClient({
			baseURL,
			plugins: [deviceAuthorizationClient()],
			fetchOptions: {
				auth: {
					type: "Bearer",
					token: () => (baseURL === getServerUrl() ? (store.get("token") ?? "") : ""),
				},
			},
		});

	const device = createDeviceLogin();

	async function login(url: string, onCode: (code: LoginCode) => void) {
		const serverUrl = url.trim().replace(/\/+$/, "") || defaultServerUrl;
		const authClient = getAuthClient(serverUrl);
		const token = await device.login({
			onCode,
			openBrowser: (url) => shell.openExternal(url),
			requestCode: async (signal) => {
				const { data, error } = await authClient.device.code(
					{ client_id: clientId },
					{ headers: deviceHeaders(), signal },
				);
				// a plain object would reach the UI as "[object Object]"
				if (error) {
					const { error_description, message, statusText, status } = error as {
						error_description?: string;
						message?: string;
						status: number;
						statusText: string;
					};
					throw new Error(error_description || message || `${status} ${statusText}`);
				}
				return data;
			},
			requestToken: async (deviceCode, signal) => {
				const res = await authClient.device.token(
					{
						grant_type: "urn:ietf:params:oauth:grant-type:device_code",
						device_code: deviceCode,
						client_id: clientId,
					},
					{ headers: deviceHeaders(), signal },
				);
				return res.data ?? res.error;
			},
		});
		if (!token) return false;
		setServerUrl(serverUrl);
		store.set("token", token);
		return true;
	}

	const getSession = async () =>
		store.get("token") ? (await getAuthClient().getSession()).data : null;

	async function logout() {
		await getAuthClient()
			.signOut()
			.catch(() => {});
		store.delete("token");
	}

	async function getToken() {
		const token = store.get("token");
		return token ?? null;
	}

	return {
		getDefaultServerUrl: () => defaultServerUrl,
		getServerUrl,
		login,
		cancelLogin: device.cancelLogin,
		getSession,
		getToken,
		logout,
	};
}
