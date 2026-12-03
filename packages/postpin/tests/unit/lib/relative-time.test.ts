import { describe, expect, it } from "vitest";
import { formatCompactTime, formatRelativeTime } from "#lib/relative-time.ts";

// local times, so the test doesn't depend on the time zone
const now = new Date(2026, 11, 3, 14, 40);
const at = (month: number, day: number, hour: number, minute: number, year = 2026) =>
	new Date(year, month, day, hour, minute);
const clock = (d: Date) => new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(d);

describe("formatRelativeTime (tables)", () => {
	it("today and yesterday as a word, with the time", () => {
		const today = at(11, 3, 0, 5);
		const yesterday = at(11, 2, 23, 50);
		expect(formatRelativeTime(today, now)).toBe(`Today, ${clock(today)}`);
		expect(formatRelativeTime(yesterday, now)).toBe(`Yesterday, ${clock(yesterday)}`);
	});

	it("a time slightly ahead counts as today", () => {
		const ahead = at(11, 3, 14, 42);
		expect(formatRelativeTime(ahead, now)).toBe(`Today, ${clock(ahead)}`);
	});

	it("earlier this year: day and time, without the year", () => {
		const d = at(10, 28, 10, 0);
		const text = formatRelativeTime(d, now);
		expect(text).toContain(clock(d));
		expect(text).not.toContain("2026");
	});

	it("another year: the date with the year", () => {
		const d = at(10, 12, 9, 0, 2025);
		expect(formatRelativeTime(d, now)).toBe(
			new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(d),
		);
	});
});

describe("formatCompactTime (cards)", () => {
	it.each([
		[at(11, 3, 14, 40), "now"],
		[at(11, 3, 14, 42), "now"],
		[at(11, 3, 14, 39), "1 min"],
		[at(11, 3, 14, 5), "35 min"],
		[at(11, 3, 9, 12), "5 h"],
		[at(11, 2, 14, 41), "23 h"],
		[at(10, 28, 10, 0), "5 d"],
		[at(8, 1, 10, 0), "3 mo"],
		[at(10, 12, 9, 0, 2025), "1 y"],
	])("%s → %s", (d, expected) => {
		expect(formatCompactTime(d, now)).toBe(expected);
	});
});
