import { expect, it, vi } from "vitest";
import { runProcess, type ProcessAddon } from "../src/native.ts";

it("kills a stalled encoder test and drains the process handle before rejecting", async () => {
	vi.useFakeTimers();
	try {
		const kill = vi.fn(() => true);
		const addon = {
			spawn: () => 1,
			poll: vi.fn(() => ({
				running: !kill.mock.calls.length,
				stdout: "",
				stderr: "",
				exitCode: null,
				signal: null,
			})),
			kill,
			ensureExecutable: () => {},
		} satisfies ProcessAddon;
		const result = expect(runProcess(addon, "ffmpeg", [], { timeoutMs: 500 })).rejects.toThrow(
			"timed out",
		);
		await vi.advanceTimersByTimeAsync(750);
		await result;
		expect(addon.kill).toHaveBeenCalledExactlyOnceWith(1, true);
		expect(addon.poll).toHaveBeenCalledTimes(4);
	} finally {
		vi.useRealTimers();
	}
});
