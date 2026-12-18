// Baselight over FLAPI, connected to the FLAPI server inside the running application (setup.ts,
// control.ts). The scene open in Baselight's UI is the timeline, its job the project; timeline
// marks are the markers, their categories the palette (see convert.ts).
//
// Tried live against Baselight LOOK 7.0.3 on macOS: scene info, snapshot, adding, replacing and
// deleting marks with their custom data, and a preview render. Not tried yet with the full
// Baselight, Daylight or on Linux. What came out of that:
// - the scene from Application.get_current_scene is read-only for FLAPI; plain deltas are ignored
//   without an error, edits need transient write-lock deltas (inDelta)
// - category colours come as 0..1; marks' record frames are relative to the scene start
// - adding categories (Scene.set_category, ensureCategories) is from the FLAPI docs of LOOK 7.0.4,
//   not tried live yet
// - LOOK only offers QuickTime ("lqtmov") with "h264hw"/"x264" and AAC; a new scene's first
//   deliverable is JPEG at PAL 720x576, so previews come out at that size
// - RenderSetup.set_frames takes scene frames with End not included (LOOK 7.0.4: 0..10 renders
//   10 frames), like PostPin's FrameRange
// - a deliverable's RenderColourSpace "None" renders the stack output, the scene's working space
//   (T-Log/E-Gamut 2 by default), so the preview came out flat and tagged BT.709. The automatic
//   QuickTime tag of "WebVideo_Rec709_2025" and the legacy tag of "Video_Full" both say BT.709.
// - one mark per frame: Scene.add_mark on a taken frame (LOOK 7.0.4) replaces the mark there,
//   category and note, and returns its id, so setMarkers refuses a taken frame
// - the h264hw movies come out full range (yuvj420p, tagged pc), the picture uses it

import type {
	FrameRange,
	NewCategory,
	NleBridge,
	NleMarker,
	PaletteColor,
	RenderRangeInfo,
	SetMarkerResult,
} from "@postpin-io/plugin-core/bridge";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { BaselightError, isHandle, withObjects, type Connection, type Handle } from "./control";
import {
	buildSnapshot,
	categoriesToAdd,
	categoryFor,
	hexToRgba,
	isTimecode,
	markIdOf,
	MARKER_DATA_KEY,
	noteOf,
	paletteOf,
	parseMarkerData,
	parseScenePath,
	pickAudioCodec,
	pickMovieType,
	pickRenderColourSpace,
	pickTemplate,
	pickVideoCodec,
	POSTPIN_DELIVERABLE,
	pruneMarkerData,
	sceneName,
	selectionRange,
	timingOf,
	toNleMarker,
	type CategoryInfo,
	type CodecInfo,
	type Deliverable,
	type FileTypeInfo,
	type MarkInfo,
	type SceneInfo,
	type ShotInfo,
	type ShotRange,
	type Timing,
} from "./convert";

type Track = <H extends Handle | null>(handle: H) => H;

/** Scene custom data key for PostPin's id of the scene, which stays when the scene is copied or renamed */
const SCENE_ID_KEY = "postpin.id";

async function currentScene(conn: Connection, track: Track): Promise<Handle> {
	// the application object is a singleton and stays, only the scene is released
	const app = await conn.call<Handle | null>("Application.get");
	if (!isHandle(app)) throw new BaselightError("Baselight didn't hand out its application");
	const scene = track(await conn.call<Handle | null>("Application.get_current_scene", {}, app));
	if (!isHandle(scene)) throw new BaselightError("Open a scene in Baselight first");
	return scene;
}

/** The current cursor (the timeline the user looks at), null when there is none */
async function currentCursor(conn: Connection, track: Track): Promise<Handle | null> {
	const app = await conn.call<Handle | null>("Application.get");
	if (!isHandle(app)) throw new BaselightError("Baselight didn't hand out its application");
	const cursor = track(await conn.call<Handle | null>("Application.get_current_cursor", {}, app));
	return isHandle(cursor) ? cursor : null;
}

/** Only the scene's timing, not all of sceneInfo, for what the plugin asks every few seconds */
async function sceneTiming(conn: Connection, scene: Handle): Promise<Timing> {
	const [fps, start] = await Promise.all([
		conn.call<number>("Scene.get_working_frame_rate", {}, scene),
		conn.call<number>("Scene.get_start_frame", {}, scene),
	]);
	const startTc = await conn.call<unknown>(
		"Scene.get_record_timecode_for_frame",
		{ frame_num: start },
		scene,
	);
	return timingOf(fps, start, isTimecode(startTc) ? startTc : null);
}

/**
 * The scene's length and, as its In and Out points, the selected shots (Baselight has no In and
 * Out points), in absolute frames
 */
async function getRenderRange(): Promise<RenderRangeInfo | null> {
	return withObjects(async (conn, track) => {
		const scene = await currentScene(conn, track).catch((err) => {
			if (err instanceof BaselightError && err.message.startsWith("Open a scene")) return null;
			throw err;
		});
		if (!scene) return null;
		const [timing, start, end, cursor] = await Promise.all([
			sceneTiming(conn, scene),
			conn.call<number>("Scene.get_start_frame", {}, scene),
			conn.call<number>("Scene.get_end_frame", {}, scene),
			currentCursor(conn, track),
		]);
		const selected = cursor
			? ((await conn.call<number[] | null>("Cursor.get_selected_shots", {}, cursor)) ?? [])
			: [];
		const selection =
			selected.length > 0
				? selectionRange(
						(await conn.call<ShotRange[] | null>(
							"Scene.get_shot_ids",
							{ firstIndex: 0, lastIndex: -1 },
							scene,
						)) ?? [],
						selected,
					)
				: null;
		const absolute = (range: FrameRange) => ({
			start: range.start + timing.offset,
			end: range.end + timing.offset,
		});
		return {
			frameRate: timing.frameRate,
			timeline: absolute({ start, end }),
			inOut: selection ? absolute(selection) : null,
		};
	});
}

async function sceneInfo(conn: Connection, scene: Handle): Promise<SceneInfo & { job: string }> {
	const [pathname, fps, start, end, categoryKeys] = await Promise.all([
		conn.call<string>("Scene.get_scene_pathname", {}, scene),
		conn.call<number>("Scene.get_working_frame_rate", {}, scene),
		conn.call<number>("Scene.get_start_frame", {}, scene),
		conn.call<number>("Scene.get_end_frame", {}, scene),
		conn.call<string[]>("Scene.get_mark_categories", {}, scene),
	]);
	const startTc = await conn.call<unknown>(
		"Scene.get_record_timecode_for_frame",
		{ frame_num: start },
		scene,
	);
	const categories = await Promise.all(
		(categoryKeys ?? []).map((key) =>
			conn.call<CategoryInfo>("Scene.get_category", { key }, scene),
		),
	);
	const { job, scene: name } = parseScenePath(pathname);
	return {
		id: await sceneId(conn, scene),
		name: sceneName(name),
		job,
		timing: timingOf(fps, start, isTimecode(startTc) ? startTc : null),
		endFrame: end,
		categories: categories.filter((category) => category && typeof category.Key === "string"),
	};
}

/** PostPin's id of the scene, written into the scene on first use (custom data needs no delta) */
async function sceneId(conn: Connection, scene: Handle): Promise<string> {
	const saved = await conn
		.call<unknown>("Scene.get_custom_data", { data_key: SCENE_ID_KEY }, scene)
		.catch(() => null);
	if (typeof saved === "string" && saved) return saved;
	const id = randomUUID();
	await conn.call("Scene.set_custom_data", { data_key: SCENE_ID_KEY, data_value: id }, scene);
	return id;
}

async function readMarks(conn: Connection, scene: Handle, track: Track): Promise<MarkInfo[]> {
	const ids =
		(await conn.call<number[]>(
			"Scene.get_mark_ids",
			{ offset: 0, count: -1, type: null },
			scene,
		)) ?? [];
	return Promise.all(
		ids.map(async (id) => {
			const mark = track(await conn.call<Handle>("Scene.get_mark", { id }, scene));
			const [frame, note, category] = await Promise.all([
				conn.call<number>("Mark.get_record_frame", {}, mark),
				conn.call<string | null>("Mark.get_note_text", {}, mark),
				conn.call<string>("Mark.get_category", {}, mark),
			]);
			return { id, frame, note, category };
		}),
	);
}

const readMarkerData = async (conn: Connection, scene: Handle) =>
	parseMarkerData(
		await conn
			.call<unknown>("Scene.get_custom_data", { data_key: MARKER_DATA_KEY }, scene)
			.catch(() => null),
	);

const writeMarkerData = (conn: Connection, scene: Handle, data: Record<string, string>) =>
	conn.call(
		"Scene.set_custom_data",
		{
			data_key: MARKER_DATA_KEY,
			data_value: Object.keys(data).length > 0 ? JSON.stringify(data) : null,
		},
		scene,
	);

/**
 * Runs `edit` in one delta (one undo step in Baselight). The scene is open in the UI, which holds
 * its write lock, so FLAPI needs transient write-lock deltas for it.
 */
async function inDelta<T>(
	conn: Connection,
	scene: Handle,
	name: string,
	edit: () => Promise<T>,
): Promise<T> {
	await conn.call("Scene.set_transient_write_lock_deltas", { enable: 1 }, scene);
	await conn.call("Scene.start_delta", { name }, scene);
	try {
		const result = await edit();
		await conn.call("Scene.end_delta", {}, scene);
		return result;
	} catch (err) {
		await conn.call("Scene.cancel_delta", {}, scene).catch(() => {});
		throw err;
	} finally {
		await conn.call("Scene.set_transient_write_lock_deltas", { enable: 0 }, scene).catch(() => {});
	}
}

async function setMarkers(list: NleMarker[]): Promise<SetMarkerResult[]> {
	return withObjects(async (conn, track) => {
		const scene = await currentScene(conn, track);
		const info = await sceneInfo(conn, scene);
		const marks = await readMarks(conn, scene, track);
		const existing = new Set(marks.map((mark) => mark.id));
		// Baselight keeps one mark per frame: Scene.add_mark on a taken frame overwrites that mark
		// and returns its id (LOOK 7.0.4), so a taken frame is refused instead, like After Effects
		const taken = new Map(marks.map((mark) => [mark.frame, mark.id]));
		const data = await readMarkerData(conn, scene);
		const results = await inDelta(conn, scene, "PostPin markers", async () => {
			const results: SetMarkerResult[] = [];
			// one at a time, FLAPI edits the scene in order
			for (const marker of list) {
				try {
					const frame = marker.frame - info.timing.offset;
					if (marker.frame < info.timing.startFrame) {
						throw new BaselightError("The marker is before the start of the scene");
					}
					// marks can't be edited: an update replaces the mark
					const oldId = markIdOf(marker.nleId);
					const there = taken.get(frame);
					if (there !== undefined && there !== oldId) {
						throw new BaselightError("Another mark in Baselight is on the same frame");
					}
					if (oldId !== null && existing.has(oldId)) {
						await conn.call("Scene.delete_mark", { id: oldId }, scene);
						existing.delete(oldId);
						delete data[String(oldId)];
						for (const [at, id] of taken) if (id === oldId) taken.delete(at);
					}
					const id = await conn.call<number>(
						"Scene.add_mark",
						{
							frame,
							category: categoryFor(marker.color, info.categories),
							note: noteOf(marker.title, marker.description),
						},
						scene,
					);
					if (marker.customData) data[String(id)] = marker.customData;
					existing.add(id);
					taken.set(frame, id);
					results.push({ nleId: String(id) });
				} catch (err) {
					results.push({ nleId: null, error: err instanceof Error ? err.message : String(err) });
				}
			}
			return results;
		});
		await writeMarkerData(conn, scene, pruneMarkerData(data, existing));
		return results;
	});
}

async function deleteMarks(ids: (current: number[]) => number[]) {
	await withObjects(async (conn, track) => {
		const scene = await currentScene(conn, track);
		const present = (await readMarks(conn, scene, track)).map((mark) => mark.id);
		const remove = ids(present).filter((id) => present.includes(id));
		if (remove.length === 0) return;
		await inDelta(conn, scene, "PostPin: remove markers", async () => {
			for (const id of remove) await conn.call("Scene.delete_mark", { id }, scene);
		});
		const data = await readMarkerData(conn, scene);
		await writeMarkerData(
			conn,
			scene,
			pruneMarkerData(
				data,
				present.filter((id) => !remove.includes(id)),
			),
		);
	});
}

// ---------------------------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------------------------

interface OpStatus {
	Status: string;
	Progress: number;
	ProgressText?: string;
	TimeRemaining?: number;
	Errors?: number;
}

const FAILED = new Set(["Crashed", "Stopped", "Too New", "Failed"]);

let rendering = false;

/**
 * Renders the scene, or the range of it, into an H.264 movie on the local render queue. A
 * deliverable named "PostPin" is the template with everything but file type, codecs and where it
 * goes, its colour space too; without one the scene's first enabled deliverable is, and PostPin
 * picks a colour space for browsers (pickRenderColourSpace). The scene's own deliverables stay
 * as they are.
 */
async function renderPreview(
	onProgress: Parameters<NleBridge["renderPreview"]>[0],
	range?: FrameRange,
): Promise<string> {
	if (rendering) throw new BaselightError("Baselight is already rendering");
	rendering = true;
	try {
		return await withObjects(async (conn, track) => {
			const scene = await currentScene(conn, track);
			const setup = track(await conn.call<Handle>("RenderSetup.create_from_scene", { scene }));
			const count = await conn.call<number>("RenderSetup.get_num_deliverables", {}, setup);
			const deliverables: Deliverable[] = [];
			for (let index = 0; index < count; index++) {
				deliverables.push(
					await conn.call<Deliverable>("RenderSetup.get_deliverable", { index }, setup),
				);
			}
			const picked = pickTemplate(deliverables);
			if (!picked) {
				throw new BaselightError(
					`Set up a deliverable in Baselight's Render view first, PostPin renders with its format. Name it "${POSTPIN_DELIVERABLE}" to choose the colour space too.`,
				);
			}
			const { template } = picked;
			const movieType = pickMovieType(
				await conn.call<FileTypeInfo[]>("RenderSetup.get_movie_types"),
			);
			if (!movieType)
				throw new BaselightError("Baselight can't render MP4 or QuickTime movies here");
			const codec = pickVideoCodec(
				await conn.call<CodecInfo[]>("RenderSetup.get_movie_codecs", { movieType: movieType.Key }),
			);
			if (!codec) throw new BaselightError(`Baselight has no H.264 codec for ${movieType.Text}`);
			const audio = pickAudioCodec(
				await conn.call<CodecInfo[]>("RenderSetup.get_movie_audio_codecs", {
					movieType: movieType.Key,
				}),
			);
			// the "PostPin" deliverable keeps its colour space and tag
			const colour = picked.own
				? null
				: pickRenderColourSpace(
						template.RenderColourSpace,
						(await conn.call<string[] | null>(
							"FormatSet.get_colour_space_names",
							{},
							track(await conn.call<Handle>("Scene.get_formats", {}, scene)),
						)) ?? [],
					);
			if (!picked.own && !colour) {
				console.warn(
					"[Baselight] no Rec.709 colour space, the preview renders in the deliverable's",
				);
			}

			const name = `postpin-preview-${randomUUID()}`;
			const container = os.tmpdir();
			await conn.call("RenderSetup.delete_all_deliverables", {}, setup);
			await conn.call(
				"RenderSetup.add_deliverable",
				{
					deliverable: {
						...template,
						Name: "PostPin preview",
						Disabled: 0,
						IsMovie: 1,
						FileType: movieType.Key,
						MovieCodec: codec.Key,
						AudioCodec: audio?.Key ?? null,
						FastStart: 1,
						...(colour && {
							RenderColourSpace: colour.space,
							ColourSpaceTag: colour.tag,
						}),
						// Baselight LOOK 7.0.3 ignores Container for this and writes to "/" (read-only),
						// an absolute OutputDirectory is honoured
						Container: "",
						OutputDirectory: container,
						FileNamePrefix: name,
						// Baselight builds the file name as prefix + extension and fails on null
						FileNameExtension: movieType.Extensions?.[0] ?? ".mov",
					},
				},
				setup,
			);
			if (range) {
				const { offset } = await sceneTiming(conn, scene);
				await conn.call(
					"RenderSetup.set_frames",
					{
						frames: [{ _type: "FrameRange", Start: range.start - offset, End: range.end - offset }],
					},
					setup,
				);
			} else {
				await conn.call("RenderSetup.select_all", {}, setup);
			}
			const file = await conn.call<string>(
				"RenderSetup.get_output_filename_for_deliverable",
				{ index: 0, leave_container: 0, frame: -1 },
				setup,
			);

			const queue = track(await conn.call<Handle>("QueueManager.create_local"));
			const op = await conn.call<{ ID: number; Warning?: string | null }>(
				"RenderSetup.submit_to_queue",
				{
					queue,
					opname: `PostPin preview of ${sceneName(parseScenePath(await conn.call<string>("Scene.get_scene_pathname", {}, scene)).scene)}`,
				},
				setup,
			);
			onProgress({ percent: 0, estimatedTimeRemainingMs: 0 });
			for (;;) {
				await new Promise((resolve) => setTimeout(resolve, 1000));
				const status = await conn.call<OpStatus>(
					"QueueManager.get_operation_status",
					{ id: op.ID },
					queue,
				);
				// a failed render can still end as "Done", with Errors counted and the reason in ProgressText
				if (FAILED.has(status.Status) || (status.Status === "Done" && status.Errors)) {
					throw new BaselightError(
						`Baselight's render ${status.Status.toLowerCase()}${status.ProgressText ? `: ${status.ProgressText}` : ""}`,
					);
				}
				if (status.Status === "Done") break;
				onProgress({
					percent: Math.round((status.Progress ?? 0) * 100),
					estimatedTimeRemainingMs: Math.round(Number(status.TimeRemaining ?? 0) * 1000) || 0,
				});
			}
			await conn.call("QueueManager.archive_operation", { id: op.ID }, queue).catch(() => {});
			onProgress({ percent: 100, estimatedTimeRemainingMs: 0 });
			return path.isAbsolute(file) ? file : path.join(container, file);
		});
	} finally {
		rendering = false;
	}
}

// ---------------------------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------------------------

async function readShots(conn: Connection, scene: Handle, track: Track): Promise<ShotInfo[]> {
	const count = await conn.call<number>("Scene.get_num_shots", {}, scene);
	if (!count) return [];
	const entries =
		(await conn.call<{ ShotId: number; StartFrame: number; EndFrame: number }[] | null>(
			"Scene.get_shot_ids",
			{ firstIndex: 0, lastIndex: count - 1 },
			scene,
		)) ?? [];
	return Promise.all(
		entries.map(async (entry): Promise<ShotInfo> => {
			const shot = track(
				await conn.call<Handle>("Scene.get_shot", { shot_id: entry.ShotId }, scene),
			);
			const [fps, srcTc, sequence, categories] = await Promise.all([
				conn.call<number>("Shot.get_frame_rate", {}, shot).catch(() => null),
				conn.call<unknown>("Shot.get_src_start_timecode", {}, shot).catch(() => null),
				conn.call<Handle | null>("Shot.get_sequence_descriptor", {}, shot).catch(() => null),
				conn.call<unknown>("Shot.get_categories", {}, shot).catch(() => null),
			]);
			let filePath: string | null = null;
			let name = "";
			if (isHandle(sequence)) {
				track(sequence);
				const [full, base] = await Promise.all([
					conn
						.call<string>("SequenceDescriptor.get_full_filename_with_F", {}, sequence)
						.catch(() => null),
					conn.call<string>("SequenceDescriptor.get_name", {}, sequence).catch(() => null),
				]);
				filePath = full || null;
				name = base || (filePath ? path.basename(filePath) : "");
			}
			// a set comes back as { _type: "set", key: 1, ... }
			const category =
				categories && typeof categories === "object"
					? (Object.keys(categories).find((key) => key !== "_type") ?? null)
					: null;
			return {
				id: entry.ShotId,
				startFrame: entry.StartFrame,
				endFrame: entry.EndFrame,
				fps: typeof fps === "number" && fps > 0 ? fps : null,
				srcStartTimecode: isTimecode(srcTc) ? srcTc : null,
				filePath,
				name,
				category,
			};
		}),
	);
}

/**
 * Adds the mark categories the scene lacks (PostPin's "Baselight VFX" becomes "VFX"), in one
 * delta, and returns the mark categories after. A category that couldn't be added is missing
 * from them; plugin-core then writes the category into the note as before.
 */
async function ensureCategories(categories: NewCategory[]): Promise<PaletteColor[]> {
	return withObjects(async (conn, track) => {
		const scene = await currentScene(conn, track);
		const info = await sceneInfo(conn, scene);
		// strip categories too: a name taken there isn't overwritten. Not knowing them, nothing is
		// added: the error reaches plugin-core, which keeps the categories as tags with a warning.
		const stripKeys = (await conn.call<string[]>("Scene.get_strip_categories", {}, scene)) ?? [];
		const strips = stripKeys.map((key) => ({ Key: key, Name: key }));
		const toAdd = categoriesToAdd(categories, [...info.categories, ...strips]);
		if (toAdd.length > 0) {
			await inDelta(conn, scene, "PostPin categories", async () => {
				for (const category of toAdd) {
					const colour = hexToRgba(category.hex) ?? [0.5, 0.5, 0.5, 1];
					// one failing (a read-only name) doesn't stop the others
					await conn
						.call("Scene.set_category", { name: category.name.trim(), colour }, scene)
						.catch((err: unknown) => {
							console.warn(`[Baselight] couldn't add the category ${category.name}:`, err);
						});
				}
			});
		}
		return paletteOf((await sceneInfo(conn, scene)).categories);
	});
}

export function createBaselightAdapter(): NleBridge {
	return {
		getCapabilities: async () => ({
			hostName: "Baselight",
			// the scene's mark categories; with no scene open there are none to offer
			palette: await withObjects(async (conn, track) => {
				const scene = await currentScene(conn, track);
				return paletteOf((await sceneInfo(conn, scene)).categories);
			}).catch(() => []),
			renderPresets: false,
			renderToDisk: false,
			snapshotClips: true,
			// kept in the scene's custom data, invisible in Baselight
			customMarkerData: true,
			createsCategories: true,
			seeks: true,
			readsPlayhead: true,
			// the selected shots stand in for In and Out points
			rendersRange: true,
		}),
		getProjectId: () =>
			withObjects(async (conn, track) => {
				const scene = await currentScene(conn, track);
				return parseScenePath(await conn.call<string>("Scene.get_scene_pathname", {}, scene)).job;
			}),
		getTimelineInfo: () =>
			withObjects(async (conn, track) => {
				const scene = await currentScene(conn, track).catch((err) => {
					if (err instanceof BaselightError && err.message.startsWith("Open a scene")) return null;
					throw err;
				});
				if (!scene) return null;
				const info = await sceneInfo(conn, scene);
				return {
					id: info.id,
					name: info.name,
					projectId: info.job,
					projectName: info.job,
					startFrame: info.timing.startFrame,
				};
			}),
		getMarkers: () =>
			withObjects(async (conn, track) => {
				const scene = await currentScene(conn, track);
				const info = await sceneInfo(conn, scene);
				const data = await readMarkerData(conn, scene);
				return (await readMarks(conn, scene, track)).map((mark) =>
					toNleMarker(mark, info.timing, data),
				);
			}),
		setMarkers,
		removeMarkers: async (nleIds) => {
			const ids = nleIds.map(markIdOf).filter((id): id is number => id !== null);
			await deleteMarks(() => ids);
		},
		clearMarkers: () => deleteMarks((present) => present),
		// The current cursor (the timeline the user looks at) moves to the scene's timeline frame
		seekTo: (frame) =>
			withObjects(async (conn, track) => {
				const scene = await currentScene(conn, track);
				const timing = await sceneTiming(conn, scene);
				const cursor = await currentCursor(conn, track);
				if (!cursor) throw new BaselightError("Baselight has no timeline open to move");
				await conn.call("Cursor.set_frame", { frame: frame - timing.offset }, cursor);
			}),
		// The current cursor's frame, in the scene's timeline frames like seekTo; the plugin asks
		// a few times a second
		getPlayhead: () =>
			withObjects(async (conn, track) => {
				const cursor = await currentCursor(conn, track);
				if (!cursor) return null;
				const scene = await currentScene(conn, track);
				const [timing, frame] = await Promise.all([
					sceneTiming(conn, scene),
					conn.call<number>("Cursor.get_frame", {}, cursor),
				]);
				return typeof frame === "number" ? frame + timing.offset : null;
			}),
		ensureCategories,
		getRenderRange,
		getRenderPresets: async () => [],
		renderPreview,
		// Capabilities.renderToDisk is false, so the UI never offers it
		renderToDisk: async () => {
			throw new BaselightError("Baselight can't render to disk from PostPin yet");
		},
		buildTimelineSnapshot: () =>
			withObjects(async (conn, track) => {
				const scene = await currentScene(conn, track);
				const info = await sceneInfo(conn, scene);
				return buildSnapshot(info, await readShots(conn, scene, track));
			}),
	};
}
