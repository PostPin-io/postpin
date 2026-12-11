import type { Rendition } from "@postpin-io/shared/media/hls";
import type { HlsInfo } from "@postpin-io/shared/types/HlsIndex";
import { encodeHls } from "../lib/hls.ts";
import type { SourceRef, StepContext } from "./context.ts";

export interface TranscodeInput {
	source: SourceRef;
	/** already picked for the original's size; `key` is where its proxy goes */
	renditions: (Rendition & { key: string; proxyId: string })[];
	hasAudio: boolean;
	audioBitRate: number;
}

export interface TranscodeOutput {
	/** same order as the renditions */
	proxies: { hls: HlsInfo; bytes: number; codecs: string; hasAudio: boolean }[];
}

/** Encodes all renditions in one ffmpeg run, which decodes the original only once */
export async function runTranscode(
	input: TranscodeInput,
	ctx: StepContext,
): Promise<TranscodeOutput> {
	// ffmpeg reports progress several times a second; passing it on once a second is plenty
	let lastProgress = 0;
	const results = await encodeHls(
		{
			input: await ctx.source(input.source),
			renditions: input.renditions,
			hasAudio: input.hasAudio,
			audioBitRate: input.audioBitRate,
			encoder: ctx.encoder,
		},
		(index, body) => ctx.put(input.renditions[index]!.key, body, "video/mp4"),
		(fraction) => {
			const now = Date.now();
			if (now - lastProgress < 1000) return;
			lastProgress = now;
			ctx.progress(fraction);
		},
	);
	return {
		proxies: results.map(({ hls, bytes, codecs, hasAudio }) => ({ hls, bytes, codecs, hasAudio })),
	};
}
