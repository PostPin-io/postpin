// The media steps without the database or the bucket: what goes in is plain data, what comes out
// is files (through StepContext.put) and plain data, one file per step next to this one. The
// server's worker runs them for its jobs (lib/delegation.ts), remote workers (PostPin Desktop, the
// headless worker) run them for the steps the server hands them over the runner API. Nothing in
// executor/ may import the database or env.
import type { StepContext } from "./context.ts";
import { runMovieBarcode } from "./movieBarcode.ts";
import { runProbe } from "./probe.ts";
import { runSceneDetect } from "./sceneDetect.ts";
import { runSeekSprites } from "./seekSprites.ts";
import { runShotThumbnails } from "./shotThumbnails.ts";
import { runThumbnail } from "./thumbnail.ts";
import { runTranscode } from "./transcode.ts";

export type { SourceRef, StepContext } from "./context.ts";

/** Every step a remote worker can run, by name; the names are the BullMQ job names */
export const STEPS = {
	transcode: runTranscode,
	probe: runProbe,
	thumbnail: runThumbnail,
	seekSprites: runSeekSprites,
	movieBarcode: runMovieBarcode,
	sceneDetect: runSceneDetect,
	shotThumbnails: runShotThumbnails,
} as const;

export type StepName = keyof typeof STEPS;
export const STEP_NAMES = Object.keys(STEPS) as StepName[];

export type StepInput<N extends StepName> = Parameters<(typeof STEPS)[N]>[0];
export type StepOutput<N extends StepName> = Awaited<ReturnType<(typeof STEPS)[N]>>;

/** Runs a step by name, for remote workers that get it over the wire */
export function runStep<N extends StepName>(
	name: N,
	input: StepInput<N>,
	ctx: StepContext,
): Promise<StepOutput<N>> {
	const step = STEPS[name] as (input: StepInput<N>, ctx: StepContext) => Promise<StepOutput<N>>;
	return step(input, ctx);
}
