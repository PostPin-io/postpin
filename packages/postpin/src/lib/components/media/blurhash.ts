import { decode } from "blurhash";
import type { Attachment } from "svelte/attachments";

/**
 * Paints a blurhash (https://blurha.sh) into a canvas, at the canvas's own pixel size: the hash is
 * smooth, so a few pixels stretched by CSS look the same as many. An invalid hash leaves the
 * canvas empty.
 */
export function paintBlurhash(hash: string): Attachment<HTMLCanvasElement> {
	return (canvas) => {
		const context = canvas.getContext("2d");
		if (!context) return;
		try {
			const image = context.createImageData(canvas.width, canvas.height);
			image.data.set(decode(hash, canvas.width, canvas.height));
			context.putImageData(image, 0, 0);
		} catch {
			// not a blurhash: nothing to show
		}
	};
}
