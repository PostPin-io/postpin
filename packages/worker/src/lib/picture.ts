import { displaySize } from "@postpin-io/shared/media/hls";
import { ffprobe, probedRotation } from "./ffmpeg.ts";

type StoredPicture = { width: number | null; height: number | null; rotation: number | null };

/**
 * The original's picture as displayed (phone videos turned). Usually the probe stored it, but on
 * a first upload the image jobs run next to the probe, not after it: then they ask the original
 * themselves. null if that fails too, the caller picks its fallback.
 */
export async function displayedPicture(
	original: StoredPicture | null | undefined,
	originalUrl: () => Promise<string>,
) {
	// rotation null: probed before it was stored, the size alone can't tell a turned phone video
	if (original?.width && original.height && original.rotation !== null) {
		return displaySize({
			width: original.width,
			height: original.height,
			rotation: original.rotation,
		});
	}
	try {
		const video = (await ffprobe(await originalUrl())).streams.find(
			(s) => s.codec_type === "video",
		);
		if (video) {
			return displaySize({
				width: video.width,
				height: video.height,
				rotation: probedRotation(video),
			});
		}
	} catch (error) {
		console.error("Probing the original for its picture size failed", error);
	}
	return null;
}
