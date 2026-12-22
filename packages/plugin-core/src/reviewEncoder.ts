import { HARDWARE, encoderTestArgs } from "@postpin-io/shared/media/encoderProbe";
import type { H264Encoder } from "@postpin-io/shared/media/hls";

export interface EncoderChoice {
	encoder: H264Encoder;
	vaapiDevice?: string;
}

const cpu: EncoderChoice = { encoder: "libx264" };

/** Share one lazy probe between Info and uploads. Drivers may accept a small test
 * but fail when encoding several full-size renditions at once. */
export function createReviewEncoder(
	platform: string,
	test: (args: string[]) => Promise<void>,
	renderNodes: () => string[] = () => [],
) {
	async function detect(): Promise<EncoderChoice> {
		for (const encoder of HARDWARE[platform] ?? []) {
			const devices = encoder === "h264_vaapi" ? renderNodes() : [undefined];
			for (const vaapiDevice of devices) {
				try {
					await test(encoderTestArgs(encoder, vaapiDevice));
					return { encoder, vaapiDevice };
				} catch {
					// FFmpeg may know an encoder even without the device or its driver.
				}
			}
		}
		return cpu;
	}

	let selected: Promise<EncoderChoice> | undefined;
	const choice = () => (selected ??= detect().catch(() => cpu));
	return {
		preferred: async () => (await choice()).encoder,
		async encode<T>(run: (choice: EncoderChoice) => Promise<T>): Promise<T> {
			const preferred = await choice();
			if (preferred.encoder === "libx264") return run(cpu);
			try {
				return await run(preferred);
			} catch (error) {
				console.warn(`[PostPin] ${preferred.encoder} failed, retrying on CPU`, error);
				const result = await run(cpu);
				// Don't blame the GPU for a bad input that also failed on the CPU.
				selected = Promise.resolve(cpu);
				return result;
			}
		},
	};
}
