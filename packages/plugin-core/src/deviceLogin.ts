import type { LoginCode } from "./bridge";

interface DeviceCode {
	user_code: string;
	device_code: string;
	verification_uri: string;
	verification_uri_complete: string;
	interval?: number;
	expires_in?: number;
}

interface TokenResponse {
	access_token?: string;
	error?: string;
	error_description?: string;
}

interface DeviceLogin {
	requestCode: (signal?: AbortSignal) => Promise<DeviceCode>;
	onCode: (code: LoginCode) => void;
	openBrowser: (url: string) => Promise<unknown>;
	requestToken: (deviceCode: string, signal?: AbortSignal) => Promise<TokenResponse>;
}

// Each window or panel owns its pending sign-in. Only the caller of a successful
// attempt may persist a token or notify the UI that the session changed.
export function createDeviceLogin() {
	let cancel: (() => void) | undefined;

	async function login({ requestCode, onCode, openBrowser, requestToken }: DeviceLogin) {
		cancelLogin();
		// Some UXP runtimes don't support aborting fetch. Race every wait so Cancel
		// still returns immediately and a late response can't resume the old flow.
		const controller = typeof AbortController === "function" ? new AbortController() : null;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let stop!: () => void;
		const cancelled = new Promise<never>((_, reject) => {
			stop = () => {
				reject(new Error("Login cancelled"));
				controller?.abort();
			};
		});
		cancel = stop;
		try {
			const data = await Promise.race([cancelled, requestCode(controller?.signal)]);
			if (cancel !== stop) return null;
			onCode({ userCode: data.user_code, verificationUri: data.verification_uri });
			if (cancel !== stop) return null;
			await Promise.race([cancelled, openBrowser(data.verification_uri_complete)]);

			let interval = (data.interval ?? 5) * 1000;
			const deadline = Date.now() + (data.expires_in ?? 1800) * 1000;
			while (Date.now() < deadline) {
				const delay = new Promise<void>((resolve) => {
					timer = setTimeout(resolve, interval);
				});
				await Promise.race([cancelled, delay]);
				if (cancel !== stop) return null;
				const result = await Promise.race([
					cancelled,
					requestToken(data.device_code, controller?.signal),
				]);
				if (cancel !== stop) return null;
				if (result.access_token) return result.access_token;
				switch (result.error) {
					case "authorization_pending":
						continue;
					case "slow_down":
						interval += 5000;
						continue;
					case "access_denied":
						throw new Error("Denied in browser");
					default:
						throw new Error(result.error_description ?? "Login failed");
				}
			}
			throw new Error("Code expired");
		} catch (error) {
			if (cancel !== stop) return null;
			throw error;
		} finally {
			clearTimeout(timer);
			if (cancel === stop) cancel = undefined;
		}
	}

	function cancelLogin() {
		const stop = cancel;
		cancel = undefined;
		stop?.();
	}

	return { login, cancelLogin };
}
