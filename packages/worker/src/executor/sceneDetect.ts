import { sceneDetectArgs } from "@postpin-io/shared/media/scene-detect";
import { ffmpeg } from "../lib/ffmpeg.ts";
import type { SourceRef, StepContext } from "./context.ts";

export interface SceneDetectInput {
	source: SourceRef;
}

export interface SceneDetectOutput {
	/** what ffmpeg's metadata=print wrote, for parseSceneScores() */
	output: string;
}

export async function runSceneDetect(
	input: SceneDetectInput,
	ctx: StepContext,
): Promise<SceneDetectOutput> {
	const run = ffmpeg(sceneDetectArgs(await ctx.source(input.source)), (fraction) =>
		ctx.progress(fraction),
	);
	const chunks: Buffer[] = [];
	run.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
	await run.done;
	return { output: Buffer.concat(chunks).toString() };
}
