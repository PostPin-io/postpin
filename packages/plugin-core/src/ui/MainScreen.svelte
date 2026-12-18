<script lang="ts">
	import {
		createProject,
		createTimeline,
		getConfig,
		getExports,
		type GetExportsResponse,
		type ProjectWithTimelines,
		type Timeline,
	} from "@postpin-io/api-client-ts";
	import { createClient } from "@postpin-io/api-client-ts/client";
	import { API_VERSION_HEADER, POSTPIN_API_VERSION } from "@postpin-io/shared/api-version";
	import { onMount, untrack, type Snippet } from "svelte";
	import type {
		Capabilities,
		FileSource,
		FrameRange,
		RenderProgress,
		RenderRangeInfo,
		Settings,
		TimelineInfo,
		UploadProgress,
	} from "../bridge";
	import { apiResponseError, errorMessage } from "../errors";
	import { isTimelineChanged } from "../openTimeline";
	import { loadProjectsWithTimelines } from "../projects";
	import { renderAndUpload as runRenderAndUpload } from "../renderAndUpload";
	import { formatRange, resolveRange } from "../renderRange";
	import { prepareCompatibleUpdate } from "../autoUpdate";
	import type { AvailableUpdate } from "../bridge";
	import RefreshCw from "@lucide/svelte/icons/refresh-cw";
	import { clearMarkers } from "../sync";
	import { applyLanes, setMarkerDone, type StagedMove } from "../lanes";
	import {
		loadHistory,
		loadHistoryDetails,
		restoreFromHistory,
		type MarkerSetEntry,
	} from "../history";
	import { parseTargets, rememberTargets, targetsKey } from "./targets";
	import MarkerHistoryModal from "./MarkerHistoryModal.svelte";
	import HistoryIcon from "@lucide/svelte/icons/history";
	import FileUp from "@lucide/svelte/icons/file-up";
	import Upload from "@lucide/svelte/icons/upload";
	import { getBridges, getBuild } from "./context";
	import {
		clientReporter,
		STACK_HEADER,
		type Product,
	} from "@postpin-io/shared/logic/stack-report";
	import FileUploads from "./FileUploads.svelte";
	import HostDetailsModal from "./HostDetailsModal.svelte";
	import HostLine from "./HostLine.svelte";
	import { hostInfo } from "./hosts";
	import MarkerHeads from "./MarkerHeads.svelte";
	import MarkersTab, { type MarkerNotice } from "./MarkersTab.svelte";
	import RenderToDiskModal from "./RenderToDiskModal.svelte";
	import UploadTab, { type UploadResult } from "./UploadTab.svelte";
	import Globe from "@lucide/svelte/icons/globe";
	import SettingsModal from "./SettingsModal.svelte";
	import AccountMenu from "./AccountMenu.svelte";
	import type { Account } from "./account";
	import PostPinLogo from "./PostPinLogo.svelte";
	import VersionMismatch from "./VersionMismatch.svelte";

	interface Props {
		account: Account;
		// the programs to switch to, as menu items (<li>) in the program menu (PostPin Desktop)
		programs?: Snippet<[{ disabled: boolean }]>;
		// Extra sections in the account settings, such as Desktop’s worker.
		settingsSections?: Snippet;
		// room for the window buttons of a hidden title bar (Electron), not needed in a host panel
		titleBarInset?: boolean;
		// fetch for the API client, for hosts whose UI can't reach the server directly
		fetch?: typeof globalThis.fetch;
		// uploading video files without an editing program (PostPin Desktop)
		files?: FileSource;
	}

	let { account, programs, settingsSections, titleBarInset = true, fetch, files }: Props = $props();

	// The traffic lights sit left on macOS; Windows and Linux put their buttons right, see the header
	const isMac = navigator.userAgent.includes("Macintosh");

	const { nle, host } = getBridges();

	type TimelineExport = GetExportsResponse["exports"][number];
	interface Location {
		project: ProjectWithTimelines;
		timeline: Timeline;
	}

	const build = getBuild();
	const serverUrl = await host.getServerUrl();
	const product = new Map<string, Product>([
		["PostPin Desktop", "desktop"],
		["PostPin for Premiere Pro", "premiere"],
		["PostPin for After Effects", "aftereffects"],
		["PostPin for DaVinci Resolve", "resolve"],
	]).get(build.product);
	let reportsEnabled = $state(false);
	let reportSaveFailed = $state(false);
	// svelte-ignore state_referenced_locally
	const report =
		product && clientReporter(product, build.version, serverUrl, fetch ?? globalThis.fetch);
	function capture(error: unknown) {
		if (reportsEnabled && !settings.disableStackReports && !destroyed) report?.(error);
	}

	async function changeReporting(enabled: boolean) {
		settings.disableStackReports = !enabled;
		reportSaveFailed = false;
		try {
			await host.saveSettings($state.snapshot(settings));
		} catch {
			settings.disableStackReports = true;
			reportSaveFailed = true;
		}
	}
	const client = createClient({
		baseUrl: `${serverUrl}/api`,
		auth: async () => (await host.getToken()) ?? undefined,
		// the API answers 426 unless this plugin speaks exactly the server's API version
		headers: { [API_VERSION_HEADER]: String(POSTPIN_API_VERSION) },
		// svelte-ignore state_referenced_locally
		fetch,
	});
	// Token expired or session revoked: log out, App then shows the login screen.
	// Several requests can fail at once, so log out only once.
	let loggingOut = false;
	client.interceptors.response.use(async (response) => {
		if (response.ok) reportsEnabled = !!report && response.headers.get(STACK_HEADER) === "1";
		const contentType = response.headers.get("Content-Type") ?? "";
		if (response.ok && response.status !== 204 && !contentType.includes("json")) {
			throw new Error(
				`${serverUrl} doesn't look like a PostPin server: it answered with ` +
					`${contentType || "no content type"} instead of JSON. Check the server URL.`,
			);
		}
		if (response.status === 401 && !loggingOut) {
			loggingOut = true;
			await host.logout();
		} else if (response.status === 426 && !versionMismatch) {
			// a clone: the caller still reads the body for its error
			const body = await response.clone().json();
			versionMismatch = {
				pluginApiVersion: body.clientApiVersion ?? POSTPIN_API_VERSION,
				serverApiVersion: body.serverApiVersion,
				serverRelease: body.serverRelease ?? null,
			};
		}
		return response;
	});
	client.interceptors.error.use(apiResponseError);
	// handle server not reachable
	client.interceptors.error.use((error, response) => {
		if (response || !(error instanceof TypeError)) return error;
		return new Error(
			`Can't reach the PostPin server at ${serverUrl}. Check that it's running and that ` +
				`you're online, or log out and pick another server.`,
			{ cause: error },
		);
	});

	let versionMismatch = $state<{
		pluginApiVersion: number | string;
		serverApiVersion: number;
		serverRelease?: string | null;
	} | null>(null);

	type NleState =
		| { status: "connecting" }
		| { status: "connected"; capabilities: Capabilities; timeline: TimelineInfo | null }
		| { status: "disconnected"; error: string };
	let nleState = $state<NleState>({ status: "connecting" });

	const [loadedProjects, lastSettings] = await Promise.all([
		// a 426 rejects the first request; the interceptor set versionMismatch, which replaces the screen
		loadProjectsWithTimelines(client).catch((error: unknown): ProjectWithTimelines[] => {
			if (versionMismatch) return [];
			throw error;
		}),
		host.getSettings(),
	]);

	let projectsWithTimelines = $state(loadedProjects);

	let nleConnectTimer: ReturnType<typeof setTimeout> | null = null;
	function clearNleConnectTimer() {
		if (nleConnectTimer) {
			clearTimeout(nleConnectTimer);
			nleConnectTimer = null;
		}
	}
	// Connects to the NLE, retrying every few seconds while it isn't reachable.
	// Concurrent calls share one attempt, so there is only ever one retry loop.
	const RETRY_MS = 3000;
	let connecting: Promise<void> | null = null;
	let destroyed = false;
	function scheduleConnect() {
		if (!destroyed) nleConnectTimer = setTimeout(connectNle, RETRY_MS);
	}
	function connectNle() {
		clearNleConnectTimer();
		// Hosts can be unreachable while they work (Reaper blocks while rendering), try again later
		if (isBusy) {
			scheduleConnect();
			return Promise.resolve();
		}
		connecting ??= (async () => {
			let timeline: TimelineInfo | null;
			try {
				const [capabilities, info] = await Promise.all([
					nle.getCapabilities(),
					nle.getTimelineInfo(),
				]);
				timeline = info;
				nleState = { status: "connected", capabilities, timeline };
			} catch (err) {
				nleState = { status: "disconnected", error: errorMessage(err) };
				scheduleConnect();
				return;
			} finally {
				connecting = null;
			}
			// the timeline may have changed since it was read (a focus meanwhile)
			if (checkAgain) checkTimeline();
			// A failing PostPin request isn't an NLE problem, so it doesn't change nleState
			await applyLinked(timeline).catch(() => {});
		})();
		return connecting;
	}

	const capabilities = $derived(nleState.status === "connected" ? nleState.capabilities : null);
	const nleTimeline = $derived(nleState.status === "connected" ? nleState.timeline : null);
	// what the actions expect open in the program: another timeline open stops them (openTimeline.ts).
	// From its id and name, so reading the same timeline again (connectNle) keeps the object and the
	// lanes don't load again for it.
	const expectedNleId = $derived(nleTimeline?.id);
	const expectedNleName = $derived(nleTimeline?.name ?? "");
	const expectedNleTimeline = $derived(
		expectedNleId === undefined ? undefined : { id: expectedNleId, name: expectedNleName },
	);

	// The programs don't say when the user opens another timeline. The panel reads it again when it
	// gets the focus back (the user was in the program) and when the lanes find another one open;
	// another timeline gets its own destinations (applyLinked). Not while an action runs, some
	// programs don't answer then: a check asked for meanwhile runs once the action, the connecting
	// or the check before it is done, so a focus or a load that found another timeline isn't lost.
	let checking: Promise<void> | null = null;
	let checkAgain = false;
	function checkTimeline() {
		if (nleState.status !== "connected") return;
		if (isBusy || connecting || checking) {
			checkAgain = true;
			return;
		}
		checkAgain = false;
		checking = (async () => {
			let timeline: TimelineInfo | null;
			try {
				timeline = await nle.getTimelineInfo();
			} catch {
				// not reachable, or nothing open: connecting says which and tries again
				void connectNle();
				return;
			}
			if (nleState.status !== "connected") return;
			if (isBusy) {
				// an action started meanwhile: read again after it
				checkAgain = true;
				return;
			}
			const shown = nleState.timeline;
			if (timeline?.id === shown?.id && timeline?.name === shown?.name) return;
			nleState = { ...nleState, timeline };
			await applyLinked(timeline).catch(() => {});
		})().finally(() => {
			checking = null;
			if (checkAgain) checkTimeline();
		});
	}
	$effect(() => {
		if (!isBusy && checkAgain) untrack(checkTimeline);
	});
	function onVisibilityChange() {
		if (document.visibilityState === "visible") checkTimeline();
	}

	// An update downloaded in the background, ready to install (self-updating hosts only)
	let readyUpdate = $state<AvailableUpdate | null>(null);

	onMount(() => {
		connectNle();
		// Only now the server's API version is known: updating blindly at startup could install a
		// plugin newer than a pinned server. A 426 shows VersionMismatch, which has its own update.
		const { updater } = host;
		if (updater) {
			getConfig({ client, throwOnError: true })
				.then(({ data }) => prepareCompatibleUpdate(updater, data.apiVersion))
				.then((update) => {
					if (!destroyed) readyUpdate = update;
				})
				.catch((error: unknown) =>
					console.warn("[PostPin] update check failed:", errorMessage(error)),
				);
		}
		return () => {
			destroyed = true;
			clearNleConnectTimer();
		};
	});

	// Newest first
	async function loadExports({ project, timeline }: Location) {
		const { data } = await getExports({
			client,
			path: { projectId: project.id, timelineId: timeline.id },
			throwOnError: true,
		});
		return data.exports.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
	}

	function findLinked(timeline: TimelineInfo | null): Location | null {
		if (!timeline) return null;
		for (const project of projectsWithTimelines) {
			const linkedTimeline = project.timelines.find(
				(t: Timeline) => t.nleTimelineId === timeline.id,
			);
			if (linkedTimeline) return { project, timeline: linkedTimeline };
		}
		return null;
	}

	let settings = $state<Settings>(lastSettings);
	let diskSettingsModal = $state<RenderToDiskModal | null>(null);
	// Renders go to a timeline, marker actions work on one export of a timeline.
	// Both start at what the user chose for this NLE timeline before (remembered in the settings),
	// else at the linked timeline and its latest export, once the NLE is connected.
	let uploadTarget = $state<Location | null>(null);
	let markerTarget = $state<(Location & { export: TimelineExport | null }) | null>(null);
	// The NLE timeline the targets belong to: another timeline gets its own
	let targetsFor: string | null = null;

	// Fills in the targets the user hasn't chosen yet, keeps the ones they have
	async function applyLinked(timeline: TimelineInfo | null) {
		if (!timeline) return;
		if (targetsFor !== timeline.id) {
			if (targetsFor !== null) {
				uploadTarget = null;
				markerTarget = null;
			}
			targetsFor = timeline.id;
		}
		const remembered = parseTargets(settings.targets)[targetsKey(serverUrl, timeline.id)];
		const linked = findLinked(timeline);
		const rememberedUpload = remembered?.upload;
		uploadTarget ??=
			(rememberedUpload && findLocation(rememberedUpload.projectId, rememberedUpload.timelineId)) ||
			linked;
		if (!markerTarget) {
			const chosen = remembered?.marker;
			const location = (chosen && findLocation(chosen.projectId, chosen.timelineId)) || linked;
			if (!location) return;
			const exports = await refreshExports(location);
			// another timeline was opened meanwhile: its own applyLinked fills in its targets
			if (targetsFor !== timeline.id) return;
			// a remembered export that's gone falls back to the newest
			const exp =
				chosen?.timelineId === location.timeline.id && chosen.exportId
					? exports.find((e) => e.id === chosen.exportId)
					: undefined;
			markerTarget ??= { ...location, export: exp ?? exports[0] ?? null };
		}
	}

	// The render settings are kept as soon as the dialog closes, not only with the next render
	function saveRenderSettings() {
		host.saveSettings($state.snapshot(settings)).catch((err: unknown) => {
			console.warn("[PostPin] couldn't save the render settings:", errorMessage(err));
		});
	}

	// Remembers the chosen targets for the NLE timeline that's open
	function saveTargets() {
		const timeline = nleTimeline;
		if (!timeline) return;
		targetsFor = timeline.id;
		settings.targets = rememberTargets(settings.targets, targetsKey(serverUrl, timeline.id), {
			...(uploadTarget && {
				upload: { projectId: uploadTarget.project.id, timelineId: uploadTarget.timeline.id },
			}),
			...(markerTarget && {
				marker: {
					projectId: markerTarget.project.id,
					timelineId: markerTarget.timeline.id,
					exportId: markerTarget.export?.id ?? null,
				},
			}),
		});
		host.saveSettings($state.snapshot(settings)).catch((err: unknown) => {
			console.warn("[PostPin] couldn't save the chosen destinations:", errorMessage(err));
		});
	}

	// Exports of every timeline for the export picker, newest first. Loads in the background so the
	// screen doesn't wait for one request per timeline.
	let exportsByTimeline = $state<Record<string, TimelineExport[]>>({});
	async function refreshExports(location: Location) {
		const exports = await loadExports(location);
		exportsByTimeline[location.timeline.id] = exports;
		return exports;
	}
	function refreshAllExports() {
		return Promise.all(
			projectsWithTimelines.flatMap((project) =>
				project.timelines.map((timeline) => refreshExports({ project, timeline }).catch(() => [])),
			),
		);
	}
	refreshAllExports();

	// Called when a picker opens, so it lists projects and timelines created elsewhere. The modal
	// opens right away and the lists update once the data arrives.
	let refreshing: Promise<unknown> | null = null;
	function refreshProjects() {
		refreshing ??= loadProjectsWithTimelines(client)
			.then((projects) => {
				projectsWithTimelines = projects;
				return refreshAllExports();
			})
			.catch(() => {})
			.finally(() => (refreshing = null));
		return refreshing;
	}
	const projectsWithExports = $derived(
		projectsWithTimelines.map((project) => ({
			...project,
			timelines: project.timelines.map((timeline) => ({
				...timeline,
				exports: exportsByTimeline[timeline.id] ?? [],
			})),
		})),
	);

	function findLocation(projectId: string, timelineId: string): Location | null {
		const project = projectsWithTimelines.find((p) => p.id === projectId);
		const timeline = project?.timelines.find((t: Timeline) => t.id === timelineId);
		return project && timeline ? { project, timeline } : null;
	}

	async function createNewProject(name: string, organizationId?: string) {
		const { data } = await createProject({
			client,
			body: { name, organizationId },
			throwOnError: true,
		});
		projectsWithTimelines.unshift({ ...data, timelines: [] });
		return data.id;
	}

	async function createNewTimeline(projectId: string, name: string) {
		const { data } = await createTimeline({
			client,
			path: { projectId },
			body: { name },
			throwOnError: true,
		});
		projectsWithTimelines.find((p) => p.id === projectId)?.timelines.unshift(data);
		exportsByTimeline[data.id] = [];
		return data.id;
	}

	function selectUploadTarget(projectId: string, timelineId: string) {
		uploadTarget = findLocation(projectId, timelineId) ?? uploadTarget;
		saveTargets();
	}

	async function selectMarkerTarget(projectId: string, timelineId: string, exportId?: string) {
		const location = findLocation(projectId, timelineId);
		if (!location) return;
		const exports = exportsByTimeline[timelineId] ?? (await refreshExports(location));
		markerTarget = { ...location, export: exports.find((e) => e.id === exportId) ?? null };
		saveTargets();
	}

	// The tasks are tabs; files only where the host uploads files without a program
	type Tab = "upload" | "markers" | "files";
	let tab = $state<Tab>("upload");

	let log: string[] = $state([]);
	let isBusy: "syncingMarkers" | "deletingMarkers" | "restoringMarkers" | "rendering" | null =
		$state(null);
	let renderProgress = $state<RenderProgress | null>(null);
	let uploadProgress = $state<UploadProgress | null>(null);
	// encoding the review versions, 0 to 1
	let transcodeProgress = $state<number | null>(null);
	let diskRenderProgress = $state<RenderProgress | null>(null);
	// The outcome of the last Render & Upload, in its tab
	let uploadResult = $state<UploadResult | null>(null);
	let uploadError = $state<string | null>(null);
	// something went wrong that didn't stop the upload, e.g. the disk render next to it
	let uploadWarning = $state<string | null>(null);
	// The outcome of the last marker action, in the markers tab, with its undo
	let markerNotice = $state<MarkerNotice | null>(null);
	// Bumped when markers changed outside the lanes' own apply: they load again
	let lanesReload = $state(0);

	// Dock / taskbar progress for the whole run: rendering up to 45 %, uploading the rest. Encoding
	// the review versions runs alongside the upload and has only its own bar.
	// Only sends whole-percent changes, progress events can come in much faster.
	let lastDockPercent: number | null = null;
	function setDockProgress(fraction: number | null) {
		const percent = fraction === null ? null : Math.round(Math.min(Math.max(fraction, 0), 1) * 100);
		if (percent === lastDockPercent) return;
		lastDockPercent = percent;
		host.setProgress(percent === null ? null : percent / 100);
	}

	async function renderAndUpload() {
		if (!uploadTarget) return;
		const target = uploadTarget;
		const ids = { projectId: target.project.id, timelineId: target.timeline.id };
		const name = exportName.trim() || defaultExportName();

		renderProgress = null;
		transcodeProgress = null;
		uploadProgress = null;
		diskRenderProgress = null;
		uploadResult = null;
		uploadError = null;
		uploadWarning = null;
		toast = null;
		log = [];
		isBusy = "rendering";
		try {
			await host.saveSettings($state.snapshot(settings));
			// read again: the In and Out points may have moved since the last look
			const range = await currentRange();

			const { exportId, diskRender } = await runRenderAndUpload({
				nle,
				host,
				client,
				...ids,
				exportName: name,
				...(hostName && { source: hostLabel }),
				...(range && { range }),
				...(expectedNleTimeline && { expectedNleTimeline }),
				onStep: (message) => log.push(message),
				onRenderProgress: (progress) => {
					renderProgress = progress;
					setDockProgress((progress.percent / 100) * 0.45);
				},
				onTranscodeProgress: (fraction) => {
					transcodeProgress = fraction;
				},
				onUploadProgress: (progress) => {
					uploadProgress = progress;
					setDockProgress(0.45 + (progress.uploadedBytes / progress.totalBytes) * 0.55);
				},
				...(diskRenderOptions && {
					diskRender: diskRenderOptions,
					onDiskRenderProgress: (progress) => {
						diskRenderProgress = progress;
					},
				}),
			}).finally(() => setDockProgress(null));

			// Marker actions continue on the new export
			const exports = await refreshExports(target);
			markerTarget = { ...target, export: exports.find((e) => e.id === exportId) ?? null };
			saveTargets();

			// the next upload gets a name of its own
			exportName = "";
			const url = `/projects/${ids.projectId}/timelines/${ids.timelineId}/exports/${exportId}`;
			uploadResult = { exportName: name, url, diskPath: null };
			log.push("Processing started, opening export in browser...");
			await host.openInBrowser(url);
			if (!diskRender) {
				log.push("Uploaded. Markers now sync with the new export.");
				return;
			}
			// the upload is done, the NLE may still render the disk file
			log.push("Uploaded. Still rendering to disk...");
			const result = await diskRender;
			if ("error" in result) {
				uploadWarning = `The export is uploaded, but the disk render failed: ${result.error}`;
				log.push("Uploaded.");
			} else {
				uploadResult = { ...uploadResult, diskPath: result.path };
				log.push(`Uploaded and rendered to ${result.path}`);
			}
		} catch (err) {
			capture(err);
			uploadError = errorMessage(err);
		} finally {
			isBusy = null;
			lanesReload++;
			// Only a finished upload can announce its result. Marker actions share isBusy.
			const message = uploadError ?? uploadWarning ?? log.at(-1);
			if (message) showToast(message, "upload");
		}
		// read the program again, e.g. another timeline was open: only now, busy it would wait
		if (uploadError) connectNle();
	}

	// What the export is called when the name field is left empty: the NLE timeline and the time
	let exportName = $state("");
	function defaultExportName() {
		const when = new Date().toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
		return nleTimeline ? `${nleTimeline.name} ${when}` : "";
	}

	// The outcome of an action shows as a toast for a few seconds, when its tab isn't the one shown
	const TOAST_MS = 5000;
	let toast = $state<{ message: string; source?: Tab } | null>(null);
	function showToast(message: string, source?: Tab) {
		if (source !== tab) toast = { message, source };
	}
	$effect(() => {
		if (toast?.source === tab) toast = null;
	});
	$effect(() => {
		if (!toast) return;
		const timer = setTimeout(() => (toast = null), TOAST_MS);
		return () => clearTimeout(timer);
	});

	// The lanes load from the chosen export
	const markerContext = $derived(
		markerTarget?.export
			? {
					nle,
					client,
					projectId: markerTarget.project.id,
					timelineId: markerTarget.timeline.id,
					exportId: markerTarget.export.id,
					expectedNleTimeline,
				}
			: null,
	);
	const markerContextKey = $derived(`${nleTimeline?.id ?? ""}|${markerTarget?.export?.id ?? ""}`);

	// Runs a marker action, blocking the other buttons meanwhile; its outcome goes to the markers tab
	async function runMarkerAction<T>(
		type: NonNullable<typeof isBusy>,
		action: () => Promise<T>,
		notice: (result: T) => MarkerNotice | null,
	): Promise<T | null> {
		isBusy = type;
		toast = null;
		markerNotice = null;
		let failed = false;
		try {
			const result = await action();
			markerNotice = notice(result);
			if (markerNotice?.message) showToast(markerNotice.message, "markers");
			return result;
		} catch (err) {
			capture(err);
			markerNotice = { message: null, warnings: [], error: errorMessage(err), markerSetId: null };
			showToast(markerNotice.error!, "markers");
			failed = true;
			return null;
		} finally {
			isBusy = null;
			// read the program again, e.g. another timeline was open: only now, busy it would wait
			if (failed) connectNle();
		}
	}

	// The lanes' staged moves, both directions in one action (see lanes.ts)
	function applyMoves(staged: StagedMove[]) {
		const context = markerContext;
		if (!context) return Promise.resolve(null);
		return runMarkerAction(
			"syncingMarkers",
			() => applyLanes(context, staged),
			(result) =>
				result.status === "applied"
					? {
							message: result.report.message,
							warnings: result.report.warnings,
							error: null,
							markerSetId: result.report.markerSetId,
						}
					: null,
		);
	}

	// A marker clicked in the lanes: the program's playhead goes there. Not while it renders, some
	// programs don't answer then.
	function seekTo(frame: number) {
		if (isBusy === "rendering") return;
		nle.seekTo?.(frame).catch((err: unknown) => showToast(errorMessage(err)));
	}

	// Where the program's playhead is, for the marker lanes; they don't ask while an action runs
	const readPlayhead = () => nle.getPlayhead?.() ?? Promise.resolve(null);

	// A PostPin marker on the review page, selected there
	function openMarker(markerId: string) {
		const context = markerContext;
		if (!context) return;
		const { projectId, timelineId, exportId } = context;
		void host.openInBrowser(
			`/projects/${projectId}/timelines/${timelineId}/exports/${exportId}?marker=${encodeURIComponent(markerId)}`,
		);
	}

	// Ticks a PostPin marker off, or opens it again, like in the browser; the lanes load again
	async function resolveMarker(markerId: string, done: boolean) {
		const context = markerContext;
		if (!context) return;
		try {
			await setMarkerDone(context, markerId, done);
		} catch (err) {
			capture(err);
			markerNotice = { message: null, warnings: [], error: errorMessage(err), markerSetId: null };
		}
		lanesReload++;
	}

	let accountMenuOpen = $state(false);
	let settingsOpen = $state(false);
	let historyModal = $state<MarkerHistoryModal | null>(null);
	let clearDialog = $state<HTMLDialogElement>();
	let hostDetails = $state<HostDetailsModal | null>(null);
	let hostLine = $state<HostLine | null>(null);

	// Backups and the history live in a PostPin timeline: the marker one, else the upload one
	const historyLocation = $derived(markerTarget ?? uploadTarget);

	async function deleteMarkers() {
		const location = historyLocation;
		if (!location || !expectedNleTimeline || isBusy) return;
		clearDialog?.close();
		await runMarkerAction(
			"deletingMarkers",
			() =>
				clearMarkers({
					nle,
					client,
					projectId: location.project.id,
					timelineId: location.timeline.id,
					exportId:
						markerTarget?.timeline.id === location.timeline.id
							? (markerTarget.export?.id ?? null)
							: null,
					expectedNleTimeline,
				}),
			(report) => ({ ...report, error: null }),
		);
		lanesReload++;
	}

	function historyContext() {
		const location = historyLocation;
		return location
			? {
					nle,
					client,
					projectId: location.project.id,
					timelineId: location.timeline.id,
					expectedNleTimeline,
				}
			: null;
	}

	async function loadMarkerHistory() {
		const context = historyContext();
		if (!context) return { sets: [], uploads: [] };
		return loadHistory(context).catch((err: unknown) => {
			// the modal says so; the plugin switches to the timeline that's open
			if (isTimelineChanged(err)) checkTimeline();
			throw err;
		});
	}

	// Undo: brings back the sides the backup's action changed
	async function restore(markerSetId: string) {
		const context = historyContext();
		if (!context) return;
		await runMarkerAction(
			"restoringMarkers",
			() => restoreFromHistory(context, markerSetId),
			(report) => ({ ...report, error: null, markerSetId: null }),
		);
		lanesReload++;
	}

	function restoreMarkers(set: MarkerSetEntry) {
		return restore(set.id);
	}

	// What the disk render needs, null when it's off or this NLE can't do it
	const diskRenderOptions = $derived(
		capabilities?.renderToDisk && settings.renderToDisk
			? {
					preset: settings.renderPreset,
					targetDir: settings.outputPath.trim(),
					filename: settings.filename.trim(),
				}
			: null,
	);
	// The disk render is switched on but can't run like this
	const diskRenderProblem = $derived.by(() => {
		if (!diskRenderOptions) return null;
		if (capabilities?.renderPresets && !diskRenderOptions.preset) {
			return "Choose a render preset for the disk render.";
		}
		if (!diskRenderOptions.targetDir) return "Choose a folder for the disk render.";
		return null;
	});
	const diskSummary = $derived(
		diskRenderOptions
			? [diskRenderOptions.preset, diskRenderOptions.targetDir].filter(Boolean).join(" → ")
			: null,
	);
	// The part of the timeline to render (Capabilities.rendersRange): the program's In and Out
	// points, or timecodes typed per NLE timeline. The program doesn't tell when its In and Out
	// points move, so they are read every few seconds while the Upload tab shows.
	const RANGE_POLL_MS = 2000;
	const rendersRange = $derived(!!capabilities?.rendersRange && !!nle.getRenderRange);
	let rangeInfo = $state<RenderRangeInfo | null>(null);
	let rangeFields = $state<Record<string, { inText: string; outText: string }>>({});
	const rangeKey = $derived(nleTimeline?.id ?? "");
	const rangeChoice = $derived({
		useInOut: settings.useInOut ?? false,
		inText: rangeFields[rangeKey]?.inText ?? "",
		outText: rangeFields[rangeKey]?.outText ?? "",
	});
	const resolvedRange = $derived(rangeInfo ? resolveRange(rangeChoice, rangeInfo) : null);
	$effect(() => {
		const read = nle.getRenderRange?.bind(nle);
		if (!read || !rendersRange || tab !== "upload" || !rangeKey) {
			rangeInfo = null;
			return;
		}
		if (isBusy) return;
		let stopped = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const poll = async () => {
			if (document.visibilityState === "visible") {
				const info = await read().catch(() => null);
				if (stopped) return;
				rangeInfo = info;
			}
			if (!stopped) timer = setTimeout(poll, RANGE_POLL_MS);
		};
		void poll();
		return () => {
			stopped = true;
			clearTimeout(timer);
		};
	});
	function setRangeField(field: "inText" | "outText", text: string) {
		rangeFields[rangeKey] = { ...rangeChoice, [field]: text };
	}
	function setUseInOut(on: boolean) {
		settings.useInOut = on;
		saveRenderSettings();
	}
	// What renders, read from the program right before the render
	async function currentRange(): Promise<FrameRange | null> {
		if (!rendersRange || !nle.getRenderRange) return null;
		const info = await nle.getRenderRange();
		if (!info) throw new Error(`No timeline open in ${hostLabel}`);
		rangeInfo = info;
		const resolved = resolveRange(rangeChoice, info);
		if (resolved.error !== undefined) throw new Error(resolved.error);
		return resolved.range;
	}
	// what the range line says below the fields
	const rangeNote = $derived.by(() => {
		if (!rangeInfo || !resolvedRange) return null;
		if (resolvedRange.error !== undefined) return null;
		if (rangeChoice.useInOut && !rangeInfo.inOut) {
			return inOutName
				? `Nothing selected in ${hostLabel}, the whole timeline renders.`
				: `No In and Out points set in ${hostLabel}, the whole timeline renders.`;
		}
		const range = resolvedRange.range ?? rangeInfo.timeline;
		const seconds =
			((range.end - range.start) * rangeInfo.frameRate.fpsDenominator) /
			rangeInfo.frameRate.fpsNumerator;
		const length = `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
		return `${resolvedRange.range ? "Renders" : "Renders the whole timeline,"} ${formatRange(range, rangeInfo)} (${length})`;
	});

	// the disk render settings stay reachable when they are what blocks the render
	const canEditRenderSettings = $derived(
		nleState.status === "connected" && !!uploadTarget && !isBusy,
	);
	const rangeProblem = $derived(resolvedRange?.error ?? null);
	const canRender = $derived(
		canEditRenderSettings && !!nleTimeline && !diskRenderProblem && !rangeProblem,
	);
	const canOpenHistory = $derived(nleState.status === "connected" && !!historyLocation && !isBusy);
	const hostName = $derived(capabilities?.hostName ?? null);
	const hostLabel = $derived(hostName ? hostInfo(hostName).displayName : "your editing app");
	const inOutName = $derived(hostName ? (hostInfo(hostName).inOutName ?? null) : null);
	// Why Render & Upload is disabled, shown below it. Nothing while an action runs, that one has
	// its own progress.
	const renderHint = $derived.by(() => {
		if (isBusy) return null;
		if (nleState.status !== "connected") return "Waiting for the connection to your editing app.";
		if (!nleTimeline) return `Open a timeline in ${hostLabel} first.`;
		if (!uploadTarget) return "Choose a destination timeline.";
		return rangeProblem ?? diskRenderProblem;
	});
	// Why the lanes can't load
	const markersUnavailable = $derived.by(() => {
		if (nleState.status === "connecting") return "Connecting to your editing app…";
		if (nleState.status === "disconnected")
			return "Waiting for the connection to your editing app.";
		if (!nleTimeline) return `The markers show once a timeline is open in ${hostLabel}.`;
		if (isBusy === "rendering") return "The markers load again once the render is done.";
		return null;
	});
	// Why there's no export to show in the PostPin lane
	const markersEmpty = $derived.by(() => {
		if (!markerTarget) return "Choose an export to exchange markers with.";
		return exportsByTimeline[markerTarget.timeline.id]?.length
			? "Choose an export to exchange markers with."
			: "This timeline has no export yet. Render & Upload one first.";
	});

	// Also works after Enter has returned focus to the panel. Never intercept a dialog or menu.
	function renderShortcut(event: KeyboardEvent) {
		if (
			event.key !== "Enter" ||
			tab !== "upload" ||
			versionMismatch ||
			!(event.metaKey || event.ctrlKey) ||
			event.altKey ||
			event.shiftKey ||
			event.isComposing ||
			event.defaultPrevented
		)
			return;
		if (
			accountMenuOpen ||
			document.querySelector("dialog[open]") ||
			(event.target instanceof Element && event.target.closest("header"))
		)
			return;
		event.preventDefault();
		if (canRender && !event.repeat) void renderAndUpload();
	}

	// Buttons in a drag region need no-drag, otherwise the window swallows their clicks
	const NO_DRAG = "[-webkit-app-region:no-drag] [app-region:no-drag]";
</script>

<svelte:window
	onerror={(event) => event instanceof ErrorEvent && capture(event.error)}
	onunhandledrejection={(event) => capture(event.reason)}
	onfocus={checkTimeline}
	onkeydown={renderShortcut}
/>
<svelte:document onvisibilitychange={onVisibilityChange} />

{#if versionMismatch}
	<VersionMismatch {...versionMismatch} />
{:else}
	<!-- Fills the window: the header and the tabs stay put, only the content below them scrolls -->
	<main class="@container flex h-screen flex-col">
		<!-- h-12 matches the window buttons' overlay on Windows (TITLE_BAR_HEIGHT in plugin-electron),
		     the end padding keeps our buttons out from under it (the env() falls back to 0 on macOS) -->
		<header
			class={[
				"@container/header flex h-12 shrink-0 items-center gap-1 border-t border-base-content/20 px-2 text-sm select-none",
				// Electron swallows pointer events in drag regions. Let a click here dismiss the menu.
				titleBarInset && !accountMenuOpen && "[-webkit-app-region:drag] [app-region:drag]",
				titleBarInset && isMac && "ms-16",
			]}
			style="padding-inline-end: calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw) + 0.5rem)"
		>
			<!-- Leave room for the picker beside native window controls. -->
			<button
				type="button"
				class={[
					"btn btn-ghost btn-sm btn-square shrink-0",
					programs && "@max-[19rem]/header:hidden",
					NO_DRAG,
				]}
				title="Open in Browser"
				onclick={() => host.openInBrowser("/")}
			>
				<PostPinLogo class="h-5 w-auto" />
			</button>

			{#if programs}
				<!-- PostPin Desktop: the line switches programs -->
				<div class={["dropdown w-96 min-w-0 shrink", NO_DRAG]}>
					<HostLine
						bind:this={hostLine}
						class="w-full @max-[23rem]/header:gap-1 @max-[23rem]/header:px-1"
						{hostName}
						status={nleState.status}
						timelineName={nleTimeline?.name ?? null}
					/>
					<ul
						tabindex="-1"
						class="dropdown-content menu z-30 mt-1 w-64 rounded-box bg-base-200 p-2 shadow"
					>
						<li class="menu-title">Program</li>
						{@render programs({ disabled: !!isBusy })}
						{#if isBusy}
							<li class="px-3 py-1 text-xs text-base-content/60">
								Switch programs once the {isBusy === "rendering" ? "render" : "marker action"} is done.
							</li>
						{/if}
					</ul>
				</div>
			{:else}
				<HostLine
					class={NO_DRAG}
					{hostName}
					status={nleState.status}
					timelineName={nleTimeline?.name ?? null}
					onDetails={() => hostDetails?.open()}
				/>
			{/if}
			<!-- free strip of the drag region, so the window can still be moved by the header -->
			<div class="min-w-8 flex-1 self-stretch" aria-hidden="true"></div>

			<button
				type="button"
				class={[
					"btn btn-ghost btn-sm btn-square shrink-0",
					programs && "@max-[23rem]/header:hidden",
					NO_DRAG,
				]}
				title="Upload and marker history"
				aria-label="History"
				data-guide="sync-to-nle/history"
				disabled={!canOpenHistory}
				onclick={() => historyModal?.open()}
			>
				<HistoryIcon size={16} />
			</button>
			{#if readyUpdate}
				<!-- installs on quit anyway; restarting now would cut off a running render or upload -->
				<button
					type="button"
					class={[
						"btn btn-ghost btn-sm shrink-0 text-primary @max-[32rem]/header:btn-square",
						NO_DRAG,
					]}
					title="Restart PostPin to install the update"
					disabled={!!isBusy}
					onclick={() => host.updater?.install()}
				>
					<RefreshCw size={14} />
					<span class="@max-[32rem]/header:sr-only">Update {readyUpdate.version}</span>
				</button>
			{/if}
			<button
				type="button"
				class={[
					"btn btn-ghost btn-sm btn-square shrink-0",
					programs && "@max-[28rem]/header:hidden",
					NO_DRAG,
				]}
				title="Open in Browser"
				aria-label="Open in Browser"
				onclick={() => host.openInBrowser("/")}
			>
				<Globe size={16} />
			</button>
			<AccountMenu
				bind:expanded={accountMenuOpen}
				{account}
				onSettings={settingsSections || reportsEnabled ? () => (settingsOpen = true) : undefined}
				onInfo={() => hostDetails?.open()}
			/>
		</header>

		<div
			role="tablist"
			class="tabs tabs-border shrink-0 flex-nowrap border-b border-base-content/10 px-2 text-sm"
		>
			<button
				type="button"
				role="tab"
				class={["tab gap-1.5 px-3", tab === "upload" && "tab-active"]}
				aria-selected={tab === "upload"}
				data-guide="sync-to-nle/upload-tab"
				onclick={() => (tab = "upload")}
			>
				<Upload size={14} /> Render & Upload
				{#if isBusy === "rendering"}<span class="loading loading-spinner loading-xs"></span>{/if}
			</button>
			<button
				type="button"
				role="tab"
				class={["tab gap-1.5 px-3", tab === "markers" && "tab-active"]}
				aria-selected={tab === "markers"}
				data-guide="sync-to-nle/markers-tab"
				onclick={() => (tab = "markers")}
			>
				<MarkerHeads /> Markers
			</button>
			{#if files}
				<button
					type="button"
					role="tab"
					class={["tab gap-1.5 px-3", tab === "files" && "tab-active"]}
					aria-selected={tab === "files"}
					onclick={() => (tab = "files")}
				>
					<FileUp size={14} /> Upload files
				</button>
			{/if}
		</div>

		{#if nleState.status === "disconnected" && tab !== "files"}
			<div
				role="alert"
				class="flex shrink-0 flex-col gap-1 border-b border-base-content/10 bg-error/10 px-4 py-2 text-sm"
			>
				<span class="break-words">{nleState.error}</span>
				<div class="flex flex-wrap items-center gap-2">
					<span class="text-xs text-base-content/60">Retrying every few seconds.</span>
					<button type="button" class="btn btn-xs" onclick={connectNle}>Retry now</button>
					{#if programs}
						<button type="button" class="btn btn-ghost btn-xs" onclick={() => hostLine?.focus()}>
							Change program…
						</button>
					{/if}
				</div>
			</div>
		{:else if nleState.status === "connected" && !nleTimeline && tab !== "files"}
			<p class="shrink-0 border-b border-base-content/10 px-4 py-2 text-sm text-base-content/60">
				No timeline open in {hostLabel}. Open one to upload it or sync its markers.
			</p>
		{/if}

		<div class="min-h-0 flex-1 overflow-y-auto">
			<div class={tab === "upload" ? "flex min-h-full flex-col" : "hidden"} role="tabpanel">
				<UploadTab
					target={uploadTarget}
					projects={projectsWithTimelines}
					onSelect={selectUploadTarget}
					onBeforeChoose={refreshProjects}
					onCreateProject={createNewProject}
					onCreateTimeline={createNewTimeline}
					bind:exportName
					namePlaceholder={nleTimeline ? `${nleTimeline.name}, date and time` : "Export name"}
					canRenderToDisk={!!capabilities?.renderToDisk}
					diskOn={!!diskRenderOptions}
					{diskSummary}
					diskProblem={diskRenderProblem}
					canEditDisk={canEditRenderSettings}
					onDiskSettings={() => diskSettingsModal?.open()}
					range={rendersRange
						? {
								hostLabel,
								inOutName,
								info: rangeInfo,
								choice: rangeChoice,
								note: rangeNote,
								problem: rangeProblem,
								onUseInOut: setUseInOut,
								onField: setRangeField,
							}
						: null}
					busy={!!isBusy}
					rendering={isBusy === "rendering"}
					{renderProgress}
					{transcodeProgress}
					{uploadProgress}
					{diskRenderProgress}
					step={log.at(-1) ?? null}
					{canRender}
					hint={renderHint}
					onRender={renderAndUpload}
					result={uploadResult}
					error={uploadError}
					warning={uploadWarning}
					onDismiss={() => (uploadResult = null)}
				/>
			</div>
			<!-- as tall as the window: the lanes scroll their rows themselves, the rest stays in view -->
			<div class={tab === "markers" ? "flex h-full flex-col" : "hidden"} role="tabpanel">
				<MarkersTab
					active={tab === "markers"}
					{hostName}
					unavailable={markersUnavailable}
					context={markerContext}
					contextKey={markerContextKey}
					reloadToken={lanesReload}
					busy={!!isBusy}
					applying={isBusy === "syncingMarkers"}
					emptyText={markersEmpty}
					target={markerTarget}
					projects={projectsWithExports}
					onSelect={selectMarkerTarget}
					onBeforeChoose={refreshProjects}
					onCreateProject={createNewProject}
					onCreateTimeline={createNewTimeline}
					onApply={applyMoves}
					onUndo={restore}
					onHistory={canOpenHistory ? () => historyModal?.open() : undefined}
					onDetails={() => hostDetails?.open()}
					onClearMarkers={() => clearDialog?.showModal()}
					onSeek={capabilities?.seeks && nle.seekTo ? seekTo : undefined}
					onReadPlayhead={capabilities?.readsPlayhead && nle.getPlayhead ? readPlayhead : undefined}
					onOpenMarker={openMarker}
					onResolve={resolveMarker}
					onTimelineChanged={checkTimeline}
					notice={markerNotice}
					onDismissNotice={() => (markerNotice = null)}
				/>
			</div>
			{#if files}
				<div class={tab === "files" ? "flex min-h-full flex-col" : "hidden"} role="tabpanel">
					<FileUploads
						{client}
						{serverUrl}
						source={files}
						projects={projectsWithTimelines}
						onBeforeChoose={refreshProjects}
						onCreateProject={createNewProject}
						onCreateTimeline={createNewTimeline}
						onExportsChanged={(projectId, timelineId) => {
							const location = findLocation(projectId, timelineId);
							if (location) refreshExports(location).catch(() => {});
						}}
						onDropped={() => (tab = "files")}
					/>
				</div>
			{/if}
		</div>
	</main>
	{#if toast}
		<div class="toast toast-end toast-bottom z-50" role="status" aria-live="polite">
			<button
				type="button"
				class="alert alert-info max-w-sm cursor-pointer text-left text-sm whitespace-normal"
				title="Dismiss"
				onclick={() => (toast = null)}
			>
				{toast.message}
			</button>
		</div>
	{/if}
	{#if capabilities?.renderToDisk}
		<RenderToDiskModal
			bind:this={diskSettingsModal}
			{capabilities}
			bind:settings
			problem={diskRenderProblem}
			onClose={saveRenderSettings}
		/>
	{/if}
	{#if settingsOpen && (settingsSections || reportsEnabled)}
		<SettingsModal onClose={() => (settingsOpen = false)}>
			{@render settingsSections?.()}
			{#if reportsEnabled}
				<section class="space-y-2 py-3">
					<label class="flex items-center gap-2">
						<input
							type="checkbox"
							class="toggle toggle-sm"
							checked={!settings.disableStackReports}
							onchange={(e) => changeReporting(e.currentTarget.checked)}
						/>
						Send error reports from this installation
					</label>
					<p class="text-xs">
						PostPin sends the error type, app version and code locations to Sentry to help fix bugs.
					</p>
					{#if reportSaveFailed}<p role="alert" class="text-error">
							Could not save your preference. Reporting is off for this session.
						</p>{/if}
				</section>
			{/if}
		</SettingsModal>
	{/if}
	<HostDetailsModal
		bind:this={hostDetails}
		{account}
		{serverUrl}
		{hostName}
		status={nleState.status}
		error={nleState.status === "disconnected" ? nleState.error : null}
		onRetry={connectNle}
		timelineName={nleTimeline?.name ?? null}
		projectName={nleTimeline?.projectName ?? null}
		thumbnailDataUrl={nleTimeline?.thumbnailDataUrl}
	/>
	<!-- Switching timelines dismisses history and any pending confirmation for the previous one. -->
	{#key expectedNleId}
		<dialog class="modal" bind:this={clearDialog} aria-labelledby="clear-markers-title">
			<div class="modal-box flex max-w-md flex-col gap-3 text-sm">
				<h3 id="clear-markers-title" class="text-lg font-bold">
					Clear all markers in {hostLabel}?
				</h3>
				<p class="break-words">
					This deletes every marker in <strong>“{expectedNleName}”</strong>, including markers
					hidden by filters. PostPin comments stay unchanged.
				</p>
				{#if historyLocation}
					<p>A backup will be saved first. You can restore the markers from History.</p>
				{:else}
					<p class="text-warning">
						Choose a PostPin timeline first so the markers can be backed up.
					</p>
				{/if}
				<div class="modal-action mt-1 flex-wrap gap-2">
					<button type="button" class="btn btn-sm" onclick={() => clearDialog?.close()}>
						Cancel
					</button>
					<button
						type="button"
						class="btn btn-sm btn-error"
						disabled={!canOpenHistory || !nleTimeline}
						onclick={deleteMarkers}
					>
						Clear all markers
					</button>
				</div>
			</div>
			<form method="dialog" class="modal-backdrop"><button>close</button></form>
		</dialog>
		<MarkerHistoryModal
			bind:this={historyModal}
			timelineName={nleTimeline?.name ?? null}
			{hostLabel}
			load={loadMarkerHistory}
			loadDetails={async (set) => {
				const context = historyContext();
				if (!context || context.timelineId !== set.timelineId)
					throw new Error("Timeline changed. Reopen History.");
				return loadHistoryDetails(context, set);
			}}
			palette={capabilities?.palette ?? []}
			onRestore={restoreMarkers}
		/>
	{/key}
{/if}
