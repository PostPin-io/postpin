// SoundCraft (ArtCraft's Pro Tools-style DAW) over its desktop control channel, see control.ts.
// A session is both project and timeline. PostPin's markers are its memory locations: markers,
// and selections as ranges. SoundCraft is alpha and its commands have no version, so names and
// result shapes follow SoundCraft 0.21 (2026-11).

import type { NleBridge, SetMarkerResult } from "@postpin-io/plugin-core/bridge";
import { randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execute, SoundCraftError } from "./control";
import {
	buildSnapshot,
	isMarker,
	planMarkerWrite,
	previewRange,
	timingOf,
	toNleMarker,
	type InspectedSession,
	type SessionFile,
	type VideoList,
} from "./convert";
import { renderPreview } from "./render";

const inspect = () => execute<InspectedSession>("session.inspect");

/**
 * The session as SoundCraft would save it. session.inspect leaves out the markers' comments and
 * colours and the session start, the session file has them. A template is the session file
 * without the audio, and writing one leaves the session as it is (path, unsaved changes).
 */
async function readSessionFile(): Promise<SessionFile> {
	const file = path.join(os.tmpdir(), `postpin-soundcraft-${randomUUID()}.sctemplate`);
	try {
		await execute("session.save_template", { path: file, replace: true });
		return JSON.parse(await readFile(file, "utf8")) as SessionFile;
	} finally {
		await rm(file, { force: true });
	}
}

async function sessionTiming() {
	const [session, file] = await Promise.all([inspect(), readSessionFile()]);
	return { session, file, timing: timingOf(session, file.timecode_start) };
}

// A session saved under a new name counts as a new one: SoundCraft has no session id
function sessionIdOf(session: InspectedSession) {
	if (!session.path) throw new SoundCraftError("Save the SoundCraft session first");
	return session.path;
}

/** The folder the session is in, which keeps its name when the session is saved under a new one */
const folderName = (session: InspectedSession) =>
	session.path ? path.basename(path.dirname(session.path)) : session.name;

async function previewOf() {
	const [{ session, timing }, videos] = await Promise.all([
		sessionTiming(),
		execute<VideoList>("video.list"),
	]);
	return { session, timing, videos, range: previewRange(session, videos, timing) };
}

async function deleteMarkers(ids: number[]) {
	const failed: string[] = [];
	// One at a time: each is its own undo step
	for (const id of ids) {
		try {
			await execute("markers.delete", { id });
		} catch (err) {
			failed.push(err instanceof Error ? err.message : String(err));
		}
	}
	if (failed.length > 0) {
		throw new SoundCraftError(`${failed.length} markers couldn't be deleted: ${failed[0]}`);
	}
}

export function createSoundCraftAdapter(): NleBridge {
	return {
		getCapabilities: async () => ({
			hostName: "SoundCraft",
			palette: "rgb",
			renderPresets: false,
			renderToDisk: false,
			snapshotClips: true,
			customMarkerData: false,
		}),
		getProjectId: async () => sessionIdOf(await inspect()),
		getTimelineInfo: async () => {
			const { session, timing } = await sessionTiming();
			const id = sessionIdOf(session);
			return {
				id,
				name: session.name,
				projectId: id,
				projectName: folderName(session),
				startFrame: timing.startFrame,
			};
		},
		getMarkers: async () => {
			const { file, timing } = await sessionTiming();
			return file.markers.filter(isMarker).map((marker) => toNleMarker(marker, timing));
		},
		setMarkers: async (list) => {
			const { session, timing } = await sessionTiming();
			const existing = new Map(
				session.markers.filter(isMarker).map((marker) => [String(marker.id), marker]),
			);
			const results: SetMarkerResult[] = [];
			// One at a time: each is its own undo step
			for (const marker of list) {
				try {
					const plan = planMarkerWrite(
						marker,
						marker.nleId === null ? undefined : existing.get(marker.nleId),
						timing,
					);
					if ("edit" in plan) {
						await execute("markers.edit", { id: plan.edit, ...plan.params });
						results.push({ nleId: String(plan.edit) });
						continue;
					}
					const added = await execute<{ id: number }>("markers.add", plan.add);
					await execute("markers.edit", { id: added.id, ...plan.params });
					// the old one goes once the new one is there
					if (plan.replaces !== null) await execute("markers.delete", { id: plan.replaces });
					results.push({ nleId: String(added.id) });
				} catch (err) {
					results.push({ nleId: null, error: err instanceof Error ? err.message : String(err) });
				}
			}
			return results;
		},
		removeMarkers: async (nleIds) => {
			const present = new Set((await inspect()).markers.filter(isMarker).map((m) => String(m.id)));
			await deleteMarkers(nleIds.filter((id) => present.has(id)).map(Number));
		},
		clearMarkers: async () => {
			await deleteMarkers((await inspect()).markers.filter(isMarker).map((m) => m.id));
		},
		getRenderPresets: async () => [],
		renderPreview: async (onProgress) => {
			const { range, timing } = await previewOf();
			return renderPreview(range, timing, onProgress);
		},
		// Capabilities.renderToDisk is false, so the UI never offers it
		renderToDisk: async () => {
			throw new SoundCraftError("SoundCraft can't render to disk from PostPin yet");
		},
		buildTimelineSnapshot: async () => {
			const { session, videos, timing, range } = await previewOf();
			return buildSnapshot(session, videos, timing, range);
		},
	};
}
