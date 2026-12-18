import { afterEach, expect, it, vi } from "vitest";
import { reportWebError, reportsOn, setReportsOn } from "#lib/stack-reports.ts";

vi.mock("$app/env", () => ({ version: "1.2.3" }));
afterEach(() => vi.unstubAllGlobals());

it("checks this browser's opt-out before accessing a stack, including changes in another tab", () => {
	const prefs = new Map<string, string>();
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => prefs.get(key) ?? null,
		setItem: (key: string, value: string) => prefs.set(key, value),
		removeItem: (key: string) => prefs.delete(key),
	});
	const get = vi.fn(() => "Error");
	const failure = Object.defineProperty(new Error(), "stack", { get });
	expect(reportsOn()).toBe(true);
	expect(setReportsOn(false)).toBe(true);
	reportWebError(failure);
	expect(get).not.toHaveBeenCalled();
	expect(prefs.size).toBe(1);
	setReportsOn(true);
	expect(reportsOn()).toBe(true);
	expect(prefs.size).toBe(0);
	prefs.set("postpin:disable-stack-reports", "1");
	reportWebError(failure);
	expect(get).not.toHaveBeenCalled();
});

it("fails closed when storage is disabled", () => {
	vi.stubGlobal("localStorage", undefined);
	expect(reportsOn()).toBe(false);
	expect(setReportsOn(false)).toBe(false);
	expect(reportsOn()).toBe(false);
});
