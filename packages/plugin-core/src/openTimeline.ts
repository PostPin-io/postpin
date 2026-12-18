import type { TimelineInfo } from "./bridge";

/** The program's timeline the plugin shows, which an action expects to find open */
export type ExpectedTimeline = Pick<TimelineInfo, "id" | "name">;

/**
 * Another timeline is open in the program than the one the plugin shows: the programs don't say
 * when the user opens another one, and the destinations chosen belong to the one shown. The action
 * stops before it reads or writes anything; the plugin switches to the open timeline after.
 */
export class TimelineChangedError extends Error {
	override name = "TimelineChangedError";

	constructor(expected: ExpectedTimeline, open: ExpectedTimeline, hostName: string) {
		super(
			`"${open.name}" is open in ${hostName} now, not "${expected.name}". Nothing was done: ` +
				`check the destination for "${open.name}" and try again.`,
		);
	}
}

export const isTimelineChanged = (err: unknown): err is TimelineChangedError =>
	err instanceof TimelineChangedError;

/** `open` isn't the expected timeline; no expectation, no difference */
export const isOtherTimeline = (
	open: ExpectedTimeline,
	expected: ExpectedTimeline | undefined,
): expected is ExpectedTimeline => !!expected && open.id !== expected.id;

/** Throws TimelineChangedError when `open` isn't the expected timeline; no expectation, no check */
export function expectOpenTimeline(
	open: ExpectedTimeline,
	expected: ExpectedTimeline | undefined,
	hostName: string,
) {
	if (isOtherTimeline(open, expected)) {
		throw new TimelineChangedError(expected, open, hostName);
	}
}
