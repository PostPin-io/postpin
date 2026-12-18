import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDeviceLogin } from "../src/deviceLogin.ts";

const code = {
	user_code: "ABCD1234",
	device_code: "device-1",
	verification_uri: "https://example.test/approve",
	verification_uri_complete: "https://example.test/approve?code=ABCD1234",
	interval: 1,
};

function flow() {
	return {
		requestCode: vi.fn(async () => code),
		openBrowser: vi.fn(async (_url: string) => {}),
		onCode: vi.fn(),
		requestToken: vi.fn(async () => ({ access_token: "approved" })),
	};
}

describe("device login", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("ignores a late code and never opens the browser after cancellation", async () => {
		const device = createDeviceLogin();
		const hooks = flow();
		let resolve!: (value: typeof code) => void;
		const pending = device.login({
			...hooks,
			requestCode: () =>
				new Promise((r) => {
					resolve = r;
				}),
		});
		device.cancelLogin();
		await expect(pending).resolves.toBeNull();
		resolve(code);
		await vi.runAllTimersAsync();
		expect(hooks.onCode).not.toHaveBeenCalled();
		expect(hooks.openBrowser).not.toHaveBeenCalled();
	});

	it("cancels the timer while the code is visible", async () => {
		const device = createDeviceLogin();
		const hooks = flow();
		const pending = device.login(hooks);
		await vi.advanceTimersByTimeAsync(500);
		expect(hooks.onCode).toHaveBeenCalledWith({
			userCode: code.user_code,
			verificationUri: code.verification_uri,
		});
		expect(hooks.openBrowser).toHaveBeenCalledWith(code.verification_uri_complete);
		device.cancelLogin();
		device.cancelLogin();
		await expect(pending).resolves.toBeNull();
		expect(vi.getTimerCount()).toBe(0);
		expect(hooks.requestToken).not.toHaveBeenCalled();
	});

	it("aborts an in-flight poll and ignores approval even when fetch ignores abort", async () => {
		const device = createDeviceLogin();
		let resolve!: (value: { access_token: string }) => void;
		let signal: AbortSignal | undefined;
		const pending = device.login({
			...flow(),
			requestToken: (_code, s) => {
				signal = s;
				return new Promise((r) => {
					resolve = r;
				});
			},
		});
		await vi.advanceTimersByTimeAsync(1000);
		device.cancelLogin();
		expect(signal?.aborted).toBe(true);
		const next = device.login(flow());
		resolve({ access_token: "stale" });
		await vi.advanceTimersByTimeAsync(1000);
		await expect(pending).resolves.toBeNull();
		await expect(next).resolves.toBe("approved");
	});

	it("can start over without AbortController while the browser is still opening", async () => {
		vi.stubGlobal("AbortController", undefined);
		const device = createDeviceLogin();
		const first = flow();
		first.openBrowser.mockImplementation(() => new Promise(() => {}));
		const pending = device.login(first);
		await vi.advanceTimersByTimeAsync(0);
		const next = device.login(flow());
		await vi.advanceTimersByTimeAsync(1000);
		await expect(pending).resolves.toBeNull();
		await expect(next).resolves.toBe("approved");
		expect(first.requestToken).not.toHaveBeenCalled();
	});

	it("still honors pending and slow-down responses", async () => {
		const device = createDeviceLogin();
		const requestToken = vi
			.fn()
			.mockResolvedValueOnce({ error: "authorization_pending" })
			.mockResolvedValueOnce({ error: "slow_down" })
			.mockResolvedValueOnce({ access_token: "approved" });
		const pending = device.login({ ...flow(), requestToken });
		await vi.advanceTimersByTimeAsync(7999);
		expect(requestToken).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(1);
		await expect(pending).resolves.toBe("approved");
	});

	it("keeps a denial in the browser distinguishable from a local cancel", async () => {
		const device = createDeviceLogin();
		const pending = device.login({
			...flow(),
			requestToken: async () => ({ error: "access_denied" }),
		});
		const result = expect(pending).rejects.toThrow("Denied in browser");
		await vi.advanceTimersByTimeAsync(1000);
		await result;
	});
});
