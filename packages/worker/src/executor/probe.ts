import { ffprobe, type ProbeResult } from "../lib/ffmpeg.ts";
import type { SourceRef, StepContext } from "./context.ts";

export interface ProbeInput {
	source: SourceRef;
}

export async function runProbe(input: ProbeInput, ctx: StepContext): Promise<ProbeResult> {
	return ffprobe(await ctx.source(input.source));
}
