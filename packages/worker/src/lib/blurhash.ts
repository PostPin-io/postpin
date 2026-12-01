import { encode } from "blurhash";
import type { Readable } from "node:stream";

/**
 * Width of the raw frames blurhashes are computed from (https://blurha.sh): ffmpeg scales a copy of
 * the image down to it. More pixels don't change the hash.
 */
export const BLURHASH_WIDTH = 32;
const BYTES_PER_PIXEL = 4;
/** Components along the longer side */
const COMPONENTS = 5;

/** ffmpeg filter for that raw copy: BLURHASH_WIDTH wide, RGBA; the height follows the image */
export const blurhashFilter = `scale=${BLURHASH_WIDTH}:-1:flags=area,format=rgba`;

/** Output options that write the raw copy to a pipe */
export const blurhashOutput = (pipe: string) => ["-frames:v", "1", "-f", "rawvideo", pipe];

export async function readAll(stream: Readable) {
	const chunks: Buffer[] = [];
	for await (const chunk of stream) chunks.push(chunk as Buffer);
	return Buffer.concat(chunks);
}

/**
 * Blurhash of a raw RGBA frame BLURHASH_WIDTH pixels wide. Its height follows from the length,
 * the components from the aspect ratio. null when the frame is unusable: the image is still fine
 * without a placeholder.
 */
export function blurhashOf(rgba: Buffer) {
	const rowBytes = BLURHASH_WIDTH * BYTES_PER_PIXEL;
	const height = Math.floor(rgba.length / rowBytes);
	if (height < 1) return null;
	// the longer side gets the most detail, the shorter one in proportion: 16:9 → 5×3
	const proportional = (short: number, long: number) =>
		Math.max(1, Math.round((COMPONENTS * short) / long));
	const componentsX = height > BLURHASH_WIDTH ? proportional(BLURHASH_WIDTH, height) : COMPONENTS;
	const componentsY = height > BLURHASH_WIDTH ? COMPONENTS : proportional(height, BLURHASH_WIDTH);
	try {
		const pixels = new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, height * rowBytes);
		return encode(pixels, BLURHASH_WIDTH, height, componentsX, componentsY);
	} catch (error) {
		console.error("Blurhash failed:", error);
		return null;
	}
}
