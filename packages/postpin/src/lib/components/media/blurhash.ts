import { decode } from "blurhash";

const BMP_HEADER = 54;

/**
 * A blurhash (https://blurha.sh) as a tiny BMP data URL, for a CSS background: it is in the
 * server-rendered HTML already, before any script ran, and the browser scales it up smoothly.
 * The hash is smooth, so a few pixels look the same as many. null for an invalid hash.
 */
export function blurhashDataUrl(hash: string, width = 16, height = 9): string | null {
	let pixels: Uint8ClampedArray;
	try {
		pixels = decode(hash, width, height);
	} catch {
		return null;
	}
	// 24-bit BMP: BGR, rows padded to 4 bytes; a negative height stores them top down
	const row = Math.ceil((width * 3) / 4) * 4;
	const size = BMP_HEADER + row * height;
	const bytes = new Uint8Array(size);
	const view = new DataView(bytes.buffer);
	bytes[0] = 0x42; // "B"
	bytes[1] = 0x4d; // "M"
	view.setUint32(2, size, true);
	view.setUint32(10, BMP_HEADER, true);
	view.setUint32(14, 40, true); // BITMAPINFOHEADER
	view.setInt32(18, width, true);
	view.setInt32(22, -height, true);
	view.setUint16(26, 1, true); // planes
	view.setUint16(28, 24, true); // bits per pixel
	view.setUint32(34, row * height, true);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const from = (y * width + x) * 4;
			const to = BMP_HEADER + y * row + x * 3;
			bytes[to] = pixels[from + 2]!;
			bytes[to + 1] = pixels[from + 1]!;
			bytes[to + 2] = pixels[from]!;
		}
	}
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return `data:image/bmp;base64,${btoa(binary)}`;
}
