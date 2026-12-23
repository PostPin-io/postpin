// Demo bridges and a demo server for the panel preview: one project with two timelines, the open
// timeline linked to "Reel 1", so the panel shows a chosen upload timeline and export like it does
// after the first sync. Names are made up: the screenshots are public.
// The markers are a little stateful: syncs, links and backups change them, so the lanes can be
// tried out (apply, then see both sides alike). A reload starts over.
import type {
	Capabilities,
	FileSource,
	HostBridge,
	NleBridge,
	NleMarker,
	Settings,
} from "../src/bridge";
import {
	changeCounts,
	exportChanges,
	nleSnapshot,
	type MarkerChanges,
} from "@postpin-io/shared/logic/marker-sets";
import type { MarkerSetCreate } from "@postpin-io/api-client-ts";
import { syncHash } from "../src/syncHash";

const resolve = {
	hostName: "Resolve",
	palette: [
		{ id: "Blue", hex: "#0000FF" },
		{ id: "Red", hex: "#FF0000" },
		{ id: "Green", hex: "#00FF00" },
		{ id: "Yellow", hex: "#FFFF00" },
	],
	renderPresets: true,
	renderToDisk: true,
	snapshotClips: true,
	customMarkerData: true,
	seeks: true,
	readsPlayhead: true,
	rendersRange: true,
} satisfies Capabilities;

export const PROGRAMS = {
	resolve,
	aftereffects: { ...resolve, hostName: "After Effects", mediaEncoderDisk: true },
	premiere: {
		hostName: "Premiere Pro",
		palette: [
			{ id: "0", hex: "#00FF00", name: "Green" },
			{ id: "1", hex: "#FF0000", name: "Red" },
		],
		renderPresets: true,
		renderPresetFile: "epr",
		renderToDisk: true,
		snapshotClips: false,
		customMarkerData: false,
		seeks: true,
		readsPlayhead: true,
		rendersRange: true,
	},
	protools: {
		hostName: "Pro Tools",
		palette: [
			{ id: "1", hex: "#FF0000", name: "Red" },
			{ id: "2", hex: "#0000FF", name: "Blue" },
		],
		renderPresets: false,
		renderToDisk: false,
		snapshotClips: false,
		customMarkerData: false,
		seeks: true,
		readsPlayhead: true,
	},
} satisfies Record<string, Capabilities>;
export type ProgramId = keyof typeof PROGRAMS;

const NOW = "2026-11-20T10:00:00.000Z";
const ORG = { id: "org-1", name: "Northlight Pictures" };
const PROJECT = {
	id: "project-1",
	name: "Harbor Lights",
	createdAt: NOW,
	updatedAt: NOW,
	nleProjectId: "nle-project",
};
const TIMELINES = [
	{ id: "timeline-1", name: "Reel 1", createdAt: NOW, updatedAt: NOW, nleTimelineId: "nle-reel-1" },
	{ id: "timeline-2", name: "Reel 2", createdAt: NOW, updatedAt: NOW, nleTimelineId: null },
];
const EXPORTS: Record<string, { id: string; name: string; createdAt: string }[]> = {
	"timeline-1": [
		{ id: "export-3", name: "Reel 1 v3", createdAt: "2026-11-19T16:00:00.000Z" },
		{ id: "export-2", name: "Reel 1 v2", createdAt: "2026-11-12T16:00:00.000Z" },
	],
	"timeline-2": [{ id: "export-4", name: "Reel 2 v1", createdAt: "2026-11-18T16:00:00.000Z" }],
};

// The marker export's categories and markers: one of each kind the lanes show
const CATEGORIES = [
	{ id: "cat-vfx", name: "VFX", color: "#E5484D" },
	{ id: "cat-sound", name: "Sound", color: "#30A46C" },
	{ id: "cat-grade", name: "Grade", color: "#3E63DD" },
];
const NLE_TIMELINE = "nle-reel-1";
type DemoMarker = ReturnType<typeof serverMarker>;
const serverMarker = (
	id: string,
	name: string,
	frame: number,
	categoryId: string,
	{
		resolved = false,
		nleId = null as string | null,
		synced = false,
		replies = 0,
		description = null as string | null,
	} = {},
) => {
	const marker = {
		id,
		name,
		frame,
		categoryId,
		resolvedAt: resolved ? NOW : null,
		description,
		duration: 0,
		exportId: "export-3",
		nleId,
		nleTimelineId: nleId ? NLE_TIMELINE : null,
		syncHash: null as string | null,
		shared: false,
		authorId: "user-1",
		guestId: null,
		resolvedById: null,
		resolvedByGuestId: null,
		createdAt: NOW,
		updatedAt: NOW,
		responses: Array.from({ length: replies }, (_, i) => ({ id: `${id}-r${i}`, content: "…" })),
	};
	if (synced) marker.syncHash = hashOf(marker);
	return marker;
};
function hashOf(
	m: Pick<DemoMarker, "name" | "description" | "frame" | "duration" | "categoryId" | "resolvedAt">,
) {
	return syncHash({
		name: m.name,
		description: m.description,
		frame: m.frame,
		duration: m.duration,
		categoryName: CATEGORIES.find((c) => c.id === m.categoryId)?.name ?? "",
		resolved: !!m.resolvedAt,
	});
}
let serverMarkers: DemoMarker[] = [
	// pulled before, moved in the program since: goes to PostPin
	serverMarker("pm-1", "Remove boom mic", 90_210, "cat-vfx", { nleId: "m4", synced: true }),
	// done in PostPin and out of the program: stays in PostPin
	serverMarker("pm-2", "Paint out the logo", 90_655, "cat-vfx", {
		resolved: true,
		description: "The brewery logo on the truck, left of frame. Track it through the pan.",
	}),
	// synced before and deleted in the program since: delete it in PostPin, or bring it back
	serverMarker("pm-3", "Door slam missing", 90_330, "cat-sound", { nleId: "m5", synced: true }),
	// new in PostPin, with replies: comes into the program
	serverMarker("pm-4", "Warmer skin tones", 90_520, "cat-grade", {
		replies: 2,
		description:
			"Her face goes a bit green under the neon. Warm it up, but keep the sign itself cold.\n" +
			"Same in the reverse shot at 01:00:24:10, it should match.\n" +
			"The wide shot can stay as it is, there she's too small to notice.\n" +
			"Check it on the client monitor, the laptop screen is too warm already.",
	}),
	// pulled before, closed in PostPin since: taken out of the program
	{
		...serverMarker("pm-5", "Match the wide shot", 90_780, "cat-grade", {
			nleId: "m3",
			synced: true,
		}),
		resolvedAt: NOW,
	},
	// changed on both sides: the user picks
	{
		...serverMarker("pm-6", "Title card typo", 90_900, "cat-vfx", { nleId: "m6", synced: true }),
		name: "Title card: wrong year",
	},
	// the same on both sides
	serverMarker("pm-8", "Hold the last shot longer", 91_050, "cat-grade", {
		nleId: "m8",
		synced: true,
	}),
];
// ?many: hundreds of markers over the whole ten minutes, most the same on both sides, a few new on
// one side, to see how the lanes read on a long, busy timeline
const many = new URLSearchParams(location.search).has("many");
const MANY = 400;
const MANY_COLORS: Record<string, string> = { VFX: "Red", Sound: "Green", Grade: "Blue" };
// spread out, in clumps here and there, deterministic so a reload shows the same
const manyFrame = (i: number) => {
	const t = (Math.sin(i * 12.9898) * 43758.5453) % 1;
	const clump = i % 5 === 0 ? Math.floor(i / 25) * 0.07 + Math.abs(t) * 0.004 : Math.abs(t);
	return 90_000 + Math.floor((clump % 1) * 14_900);
};
const manyCategory = (i: number) => CATEGORIES[i % CATEGORIES.length]!;
// every 61st only in the program, every 83rd only in PostPin
const manyNleOnly = (i: number) => i % 61 === 30;
const manyServerOnly = (i: number) => i % 83 === 40;
if (many) {
	for (let i = 0; i < MANY; i++) {
		if (manyNleOnly(i)) continue;
		const synced = !manyServerOnly(i);
		serverMarkers.push(
			serverMarker(`pm-many-${i}`, `Note ${i + 1}`, manyFrame(i), manyCategory(i).id, {
				nleId: synced ? `many-${i}` : null,
				synced,
			}),
		);
	}
}

interface DeletedMarker {
	markerId: string;
	exportId: string;
	nleId: string | null;
	nleTimelineId: string | null;
	syncHash: string | null;
}
let deletedMarkers: DeletedMarker[] = [
	// deleted in PostPin, still in the program: delete it there too, or bring it back
	{
		markerId: "pm-7",
		exportId: "export-3",
		nleId: "m7",
		nleTimelineId: NLE_TIMELINE,
		syncHash: null,
	},
];
const markerSets: ReturnType<typeof demoSet>[] = [];
function exportSnapshot() {
	return serverMarkers.map((marker) => {
		const category = CATEGORIES.find((c) => c.id === marker.categoryId);
		return {
			...marker,
			categoryName: category?.name ?? "",
			categoryColor: category?.color ?? "#888888",
			pointers: [],
		};
	});
}

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});

interface Upsert {
	id?: string;
	nleId: string | null;
	name: string;
	description: string | null;
	frame: number;
	duration?: number;
	categoryId: string;
	resolved?: boolean;
	syncHash: string | null;
}

function recordSet(body: Omit<MarkerSetCreate, "action"> & { action: string }) {
	const set = demoSet(`set-${markerSets.length + 1}`, body);
	markerSets.unshift(set);
	return set;
}

function demoSet(id: string, body: Omit<MarkerSetCreate, "action"> & { action: string }) {
	return {
		id,
		action: body.action,
		createdAt: new Date().toISOString(),
		summary: body.summary,
		timelineId: "timeline-1",
		nleTimelineId: body.nleTimelineId,
		nleTimelineName: body.nleTimelineName,
		hostName: body.hostName,
		exportId: body.exportId,
		exportName: "Reel 1 v3",
		createdBy: { id: "user-1", name: "Alex Morgan" },
		nleMarkers: nleSnapshot(body.nleMarkers),
		postpinMarkers: {
			format: 1,
			markers: exportSnapshot(),
			changes: undefined as MarkerChanges | undefined,
		},
	};
}

function finishExport(set: ReturnType<typeof recordSet>, deleted: string[]) {
	const changes = exportChanges(set.postpinMarkers.markers, exportSnapshot(), deleted);
	set.postpinMarkers.changes = changes;
	set.summary.postpin = changeCounts(changes);
}

/** Answers the API requests the panel makes while it shows, and keeps what syncs change */
export const demoFetch: typeof fetch = async (input, init) => {
	const request = input instanceof Request ? input : new Request(String(input), init);
	const url = new URL(request.url);
	const path = url.pathname.replace(/^\/api/, "");
	const body = () => request.clone().json();
	if (path === "/v1/projects") return json([{ ...PROJECT, organization: ORG }]);
	if (path === `/v1/projects/${PROJECT.id}`) return json({ ...PROJECT, timelines: TIMELINES });
	const exports = path.match(/^\/v1\/projects\/[^/]+\/timelines\/([^/]+)\/exports$/);
	if (exports) return json({ exports: EXPORTS[exports[1]!] ?? [] });
	if (path === "/v1/config") return json({ apiVersion: 2 });
	if (/^\/v1\/projects\/[^/]+\/categories$/.test(path)) {
		if (request.method !== "GET") {
			const { name, color } = await body();
			const category = { id: `cat-${CATEGORIES.length + 1}`, name, color };
			CATEGORIES.push(category);
			return json(category, 201);
		}
		return json(CATEGORIES);
	}
	if (/\/marker-sets$/.test(path)) {
		if (request.method !== "GET") return json({ id: recordSet(await body()).id });
		return json(markerSets.map(({ nleMarkers, postpinMarkers, ...item }) => item));
	}
	const history = path.match(/\/marker-sets\/([^/]+)(?:\/(nle-changes|restore))?$/);
	if (history) {
		const set = markerSets.find((s) => s.id === history[1]);
		if (!set) return json({ message: "Backup unavailable" }, 404);
		if (history[2] === "nle-changes") {
			const changes: MarkerChanges = await body();
			set.nleMarkers.changes = changes;
			set.summary.nle = changeCounts(changes);
			return new Response(null, { status: 204 });
		}
		if (history[2] === "restore") {
			const input = await body();
			const backup = recordSet({
				...input,
				action: "RESTORE",
				exportId: set.exportId,
				summary: { nle: input.nleSummary },
			});
			const wanted = new Set(set.postpinMarkers.markers.map((m) => m.id));
			const deleted = serverMarkers.filter((m) => !wanted.has(m.id)).map((m) => m.id);
			serverMarkers = set.postpinMarkers.markers.map((m) => ({ ...m }));
			finishExport(backup, deleted);
			return json({ markerSetId: backup.id, summary: backup.summary });
		}
		return json(set);
	}
	const markers = path.match(
		/^\/v1\/projects\/[^/]+\/timelines\/[^/]+\/exports\/[^/]+\/markers(\/\w+)?$/,
	);
	if (markers?.[1] === undefined && markers) return json(serverMarkers);
	if (markers?.[1] === "/deleted") return json(deletedMarkers);
	if (markers?.[1] === "/origin") {
		const frameRate = { fpsNumerator: 25, fpsDenominator: 1, dropFrame: false };
		return json({ startFrameIndex: null, webUpload: false, frameRate });
	}
	if (markers?.[1] === "/sync") {
		const input = await body();
		const { upserts, deleteIds } = input as { upserts: Upsert[]; deleteIds: string[] };
		const backup = recordSet({ ...input, action: "PUSH", exportId: "export-3" });
		const written = upserts.map((u) => {
			const existing = u.id ? serverMarkers.find((m) => m.id === u.id) : undefined;
			const marker = existing ?? serverMarker(`pm-new-${serverMarkers.length + 1}`, "", 0, "");
			Object.assign(marker, {
				name: u.name,
				description: u.description,
				frame: u.frame,
				duration: u.duration ?? marker.duration,
				categoryId: u.categoryId,
				nleId: u.nleId,
				nleTimelineId: NLE_TIMELINE,
				syncHash: u.syncHash,
				...(u.resolved !== undefined && { resolvedAt: u.resolved ? NOW : null }),
			});
			if (!existing) serverMarkers.push(marker);
			return { id: marker.id, nleId: marker.nleId };
		});
		for (const id of deleteIds) {
			const gone = serverMarkers.find((m) => m.id === id);
			if (gone) {
				deletedMarkers.push({
					markerId: id,
					exportId: "export-3",
					nleId: gone.nleId,
					nleTimelineId: NLE_TIMELINE,
					syncHash: gone.syncHash,
				});
			}
		}
		serverMarkers = serverMarkers.filter((m) => !deleteIds.includes(m.id));
		finishExport(backup, deleteIds);
		return json({ markerSetId: backup.id, markers: written });
	}
	if (markers?.[1] === "/resolve") {
		const { ids, resolved } = (await body()) as { ids: string[]; resolved: boolean };
		let count = 0;
		for (const marker of serverMarkers.filter((m) => ids.includes(m.id))) {
			if (!!marker.resolvedAt === resolved) continue;
			marker.resolvedAt = resolved ? new Date().toISOString() : null;
			count++;
		}
		return json({ count });
	}
	if (markers?.[1] === "/links") {
		const { links, forgetDeleted } = (await body()) as {
			links: { id: string; nleId: string | null; syncHash: string | null }[];
			forgetDeleted: string[];
		};
		for (const link of links) {
			const marker = serverMarkers.find((m) => m.id === link.id);
			if (marker)
				Object.assign(marker, { ...link, nleTimelineId: link.nleId ? NLE_TIMELINE : null });
		}
		deletedMarkers = deletedMarkers.filter((d) => !forgetDeleted.includes(d.markerId));
		return new Response(null, { status: 204 });
	}
	return json({ message: "Not in the demo" }, 404);
};

// A frame for the timeline thumbnail: dusk over a harbor, drawn so no image has to be shipped
function thumbnail() {
	const canvas = document.createElement("canvas");
	canvas.width = 320;
	canvas.height = 180;
	const ctx = canvas.getContext("2d")!;
	const sky = ctx.createLinearGradient(0, 0, 0, 120);
	sky.addColorStop(0, "#1d2b4f");
	sky.addColorStop(1, "#e08a4f");
	ctx.fillStyle = sky;
	ctx.fillRect(0, 0, 320, 120);
	ctx.fillStyle = "#0f1a2e";
	ctx.fillRect(0, 120, 320, 60);
	ctx.fillStyle = "#f6c56b";
	ctx.beginPath();
	ctx.arc(230, 112, 16, 0, Math.PI * 2);
	ctx.fill();
	ctx.fillStyle = "#0a1220";
	ctx.fillRect(40, 92, 70, 28);
	ctx.fillRect(60, 70, 8, 22);
	return canvas.toDataURL("image/jpeg", 0.85);
}

const pulled = (id: string) => `{"__postpin":1,"id":"${id}"}`;
const MARKERS: NleMarker[] = [
	// new in the program: goes to PostPin
	{
		nleId: "m1",
		title: "Sky too blue",
		description: "Pull the cyan out of the sky, it fights with the logo.",
		frame: 90_130,
		color: "Blue",
		customData: null,
	},
	{
		nleId: "m2",
		title: "Music too loud",
		description: "",
		frame: 90_412,
		color: "Red",
		customData: null,
	},
	// moved 20 frames since the last sync
	{
		nleId: "m4",
		title: "Remove boom mic",
		description: "#VFX",
		frame: 90_230,
		color: "Red",
		customData: pulled("pm-1"),
	},
	// closed in PostPin since: the pull takes it out
	{
		nleId: "m3",
		title: "Match the wide shot",
		description: "#Grade",
		frame: 90_780,
		color: "Blue",
		customData: pulled("pm-5"),
	},
	// renamed here, renamed differently in PostPin
	{
		nleId: "m6",
		title: "Title card: typo in the name",
		description: "#VFX",
		frame: 90_900,
		color: "Red",
		customData: pulled("pm-6"),
	},
	// deleted in PostPin since
	{
		nleId: "m7",
		title: "Old temp note",
		description: "#Sound",
		frame: 90_960,
		color: "Green",
		customData: pulled("pm-7"),
	},
	{
		nleId: "m8",
		title: "Hold the last shot longer",
		description: "#Grade",
		frame: 91_050,
		color: "Blue",
		customData: pulled("pm-8"),
	},
];

if (many) {
	for (let i = 0; i < MANY; i++) {
		if (manyServerOnly(i)) continue;
		const category = manyCategory(i).name;
		MARKERS.push({
			nleId: `many-${i}`,
			title: `Note ${i + 1}`,
			description: `#${category}`,
			frame: manyFrame(i),
			color: MANY_COLORS[category]!,
			customData: manyNleOnly(i) ? null : pulled(`pm-many-${i}`),
		});
	}
}

const playing = new URLSearchParams(location.search).has("playing");

// The timeline open in the demo program. From the console, `openDemoTimeline("Reel 2")` opens
// another one, like switching timelines in the program: the panel follows once it gets the focus.
let openTimeline = { name: "Reel 1", id: "nle-reel-1" };
Object.assign(window, {
	openDemoTimeline: (name: string, id = `nle-${name.toLowerCase().replaceAll(" ", "-")}`) => {
		openTimeline = { name, id };
	},
});

export function demoNle(program: ProgramId): NleBridge {
	let playhead = { frame: 90_600, since: performance.now() };
	let markers = MARKERS.map((m) => ({ ...m }));
	return {
		getCapabilities: async () => PROGRAMS[program],
		getProjectId: async () => "nle-project",
		getTimelineInfo: async () => ({
			...openTimeline,
			projectId: "nle-project",
			projectName: "Harbor Lights",
			thumbnailDataUrl: thumbnail(),
			startFrame: 90_000,
		}),
		getMarkers: async () => markers.map((m) => ({ ...m })),
		setMarkers: async (written) =>
			written.map((m) => {
				const existing = m.nleId ? markers.find((e) => e.nleId === m.nleId) : undefined;
				if (existing) {
					Object.assign(existing, m);
					return { nleId: existing.nleId! };
				}
				const nleId = `m${100 + markers.length}`;
				markers.push({ ...m, nleId });
				return { nleId };
			}),
		removeMarkers: async (ids) => {
			markers = markers.filter((m) => !m.nleId || !ids.includes(m.nleId));
		},
		clearMarkers: async () => {
			markers = [];
		},
		// The playhead in the demo: the window's title shows where it went
		seekTo: async (frame) => {
			document.title = `Playhead at frame ${frame} · PostPin plugin preview`;
			playhead = { frame, since: performance.now() };
		},
		// Between the markers; with ?playing in the URL it plays on at 25 fps
		getPlayhead: async () =>
			playing
				? playhead.frame + Math.floor(((performance.now() - playhead.since) / 1000) * 25)
				: playhead.frame,
		// Reel 1 runs ten minutes from 01:00:00:00, with In and Out around the first scene
		getRenderRange: async () => ({
			frameRate: { fpsNumerator: 25, fpsDenominator: 1, dropFrame: false },
			timeline: { start: 90_000, end: 105_000 },
			inOut: { start: 90_250, end: 92_000 },
		}),
		getRenderPresets: async () => ["H.264 Master", "ProRes 422 HQ"],
		pickRenderPreset: async () => "/Presets/ProRes 422 HQ.epr",
		renderPreview: () => new Promise(() => {}),
		renderToDisk: () => new Promise(() => {}),
		buildTimelineSnapshot: async () => null,
	};
}

export function demoHost(): HostBridge {
	let settings: Settings = { renderToDisk: false, outputPath: "", filename: "", renderPreset: "" };
	const nothing = async () => {};
	return {
		getServerUrl: async () => "https://app.postpin.io",
		getDefaultServerUrl: async () => "https://app.postpin.io",
		getSession: async () => ({
			user: { id: "user-1", name: "Alex Morgan", email: "alex@example.com" },
		}),
		login: async () => false,
		cancelLogin: nothing,
		logout: nothing,
		onSessionChanged: () => () => {},
		getSettings: async () => settings,
		saveSettings: async (next) => {
			settings = next;
		},
		getFileSize: async () => 0,
		uploadFile: async () => [],
		openInBrowser: nothing,
		pickDirectory: async () => "",
		setProgress: nothing,
		getToken: async () => "demo",
	};
}

/** PostPin Desktop's file uploads, without files: the tab shows, picking does nothing */
export function demoFiles(): FileSource {
	return {
		pathOf: (file) => file.name,
		pickVideoFiles: async () => [],
		onUploadRequest: () => () => {},
	};
}
