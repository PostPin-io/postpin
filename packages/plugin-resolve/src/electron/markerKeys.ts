// Resolve's JS GetMarkers() can report frames off by one from the real ones that AddMarker,
// DeleteMarkerAtFrame and UpdateMarkerCustomData use (seen one frame low on a 59.94 fps timeline,
// and on 50 fps in Resolve 21.2.2; the Python API is correct). GetMarkerCustomData can be off the
// same way, so a read can't tell the offset: it "confirms" the wrong keys. Writes use real frames,
// so the offset is measured by writing.

/** The marker calls the measurement needs, on real frames like UpdateMarkerCustomData */
export interface MarkerKeyApi {
	updateCustomData(frame: number, customData: string): Promise<boolean>;
	/** GetMarkers() again, as keys and custom data */
	read(): Promise<KeyedMarker[]>;
	/** a value no marker has, for the test write */
	token(): string;
}

/** A marker as GetMarkers() lists it: its key, maybe off by one, and its custom data */
export interface KeyedMarker {
	key: number;
	customData: string | null;
}

export const KEY_OFFSETS = [0, 1, -1];

/**
 * How far GetMarkers() keys are from real frames, null when no marker with custom data tells.
 * Writes a marker's own custom data back (it doesn't change) on the frames it may really be on:
 * only its real frame takes it. That marker has no other one within two keys, so a write on a wrong
 * frame can't reach another marker. Where every marker has a neighbour that close, one of them gets
 * a test value on a real frame instead: where GetMarkers() shows it tells the offset, and the
 * marker gets its own custom data back.
 */
export async function measureKeyOffset(
	entries: KeyedMarker[],
	api: MarkerKeyApi,
): Promise<number | null> {
	const keys = new Set(entries.map((e) => e.key));
	// Copies share custom data, so only a unique value identifies its marker
	const unique = (e: KeyedMarker) =>
		!!e.customData && entries.filter((other) => other.customData === e.customData).length === 1;
	const alone = (e: KeyedMarker) => [-2, -1, 1, 2].every((d) => !keys.has(e.key + d));

	const isolated = entries.find((e) => unique(e) && alone(e));
	if (isolated) {
		for (const offset of KEY_OFFSETS) {
			if (await api.updateCustomData(isolated.key + offset, isolated.customData!)) return offset;
		}
	}

	const known = entries.find(unique);
	if (!known) return null;
	const token = api.token();
	for (const offset of KEY_OFFSETS) {
		const frame = known.key + offset;
		if (!(await api.updateCustomData(frame, token))) continue;
		const found = (await api.read()).find((e) => e.customData === token);
		// the marker that had this frame before the test: same key, the keys didn't move
		const original = found ? entries.find((e) => e.key === found.key) : undefined;
		// (empty custom data is none, as GetMarkers() reports it)
		await api.updateCustomData(frame, original ? (original.customData ?? "") : known.customData!);
		return found ? frame - found.key : null;
	}
	return null;
}
