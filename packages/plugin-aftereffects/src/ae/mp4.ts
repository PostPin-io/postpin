// Whether an MP4 is written to its end. Media Encoder doesn't tell After Effects when it's done, so
// PostPin watches the file: an MP4 is complete once its top-level boxes add up to the file's size
// and it has its movie header (moov) and its media data (mdat). While an encoder writes, the mdat
// box has a size of 0 or one that ends past the file, and the moov box usually comes last.

/** Reads `length` bytes at `offset`; fewer at the end of the file */
export type ReadAt = (offset: number, length: number) => Promise<Uint8Array>;

export async function isCompleteMp4(size: number, readAt: ReadAt): Promise<boolean> {
	const seen = new Set<string>();
	let offset = 0;
	while (offset < size) {
		const header = await readAt(offset, 16);
		if (header.length < 8) return false;
		const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
		let boxSize = view.getUint32(0);
		const type = String.fromCharCode(...header.subarray(4, 8));
		if (boxSize === 1) {
			if (header.length < 16) return false;
			boxSize = Number(view.getBigUint64(8));
		}
		// 0: "to the end of the file", which an encoder writes until it knows the size
		if (boxSize < 8) return false;
		seen.add(type);
		offset += boxSize;
	}
	return offset === size && seen.has("moov") && seen.has("mdat");
}
