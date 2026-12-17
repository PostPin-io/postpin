<script lang="ts">
	import { onMount, tick, untrack } from "svelte";
	import { MediaQuery } from "svelte/reactivity";

	import { handleReviewShortcut } from "#lib/components/review/shortcuts/review-shortcuts.ts";
	import {
		getExport,
		getMovieBarcode,
		getProcessingJobs,
		getSeekSprites,
		getShotThumbnails,
		getUrl,
	} from "./export-view.remote.ts";
	import NoteOverlay from "./overlays/NoteOverlay.svelte";
	import PageMeta from "#lib/components/layout/PageMeta.svelte";
	import ShareHeader from "#lib/components/share-view/ShareHeader.svelte";
	import Timeline from "#lib/components/review/timeline/Timeline.svelte";
	import KeyboardShortcutsModal from "#lib/components/review/shortcuts/KeyboardShortcutsModal.svelte";
	import ShotGrid from "#lib/components/review/shots/ShotGrid.svelte";

	import Header from "#lib/components/layout/Header.svelte";
	import LoadingAnimation from "#lib/components/layout/LoadingAnimation.svelte";
	import MarkerPanel from "#lib/components/review/markers/MarkerPanel.svelte";
	import MarkerHistoryNotice from "#lib/components/review/markers/MarkerHistoryNotice.svelte";
	import {
		MarkerHistory,
		setMarkerHistory,
	} from "#lib/components/review/markers/marker-history.svelte.ts";
	import { signalGuide } from "#lib/components/guides/guide-signals.svelte.ts";
	import PointerOverlay from "#lib/components/review/overlays/PointerOverlay.svelte";
	import SubtitleOverlay from "#lib/components/review/overlays/SubtitleOverlay.svelte";
	import { getSubtitleTracks } from "#lib/components/review/timeline-data/subtitles.remote.ts";
	import SafeZoneOverlay from "#lib/components/review/overlays/SafeZoneOverlay.svelte";
	import {
		nextSafeZone,
		parseSafeZone,
		safeZoneAvailable,
		SCREEN_ASPECT,
		type SafeZone,
	} from "#lib/components/review/overlays/safe-zones.ts";
	import {
		PointerSession,
		setPointerSession,
	} from "#lib/components/review/markers/pointers/pointer-session.svelte.ts";
	import { pointersVisibleAt } from "@postpin-io/shared/logic/pointers";
	import { markerFilter } from "#lib/components/review/markers/marker-filter.svelte.ts";
	import VideoMenuBar from "#lib/components/review/player/VideoMenuBar.svelte";
	import VerticalReview from "#lib/components/review/VerticalReview.svelte";
	import PlaybackSettings from "#lib/components/review/player/PlaybackSettings.svelte";
	import { isVerticalLayout } from "#lib/components/review/vertical-view.ts";
	import LayoutToggle from "#lib/components/review/LayoutToggle.svelte";
	import VideoPlayer, {
		HLS,
		type VideoSource,
	} from "#lib/components/review/player/VideoPlayer.svelte";
	import { Pane, Splitpanes } from "svelte-splitpanes";

	import type { TimelineSnapshot } from "@postpin-io/shared/types/TimelineSnapshot";
	import { frameAtSeconds, secondsAtFrame } from "@postpin-io/shared/logic/timecode";
	import { getMarkers, getCategories } from "#lib/components/review/markers/markers.remote.ts";
	import { defaultCategory } from "#lib/components/review/markers/default-category.svelte.ts";
	import type { TimelineMode } from "#lib/components/review/player/video-player.ts";
	import type { InOut } from "#lib/components/review/timeline/timeline-view.ts";
	import {
		defaultLayout,
		defaultTallLayout,
		normalizeSizes,
		parseLayoutPreferences,
		parsePaneLayout,
		parseTallPaneLayout,
		parsePlayheads,
		parseQuality,
		parseTimelineMode,
		seekThumbnailTiles,
		reviewLayout,
		tallVideoPercent,
		type LayoutPreferences,
		type PaneLayout,
		type ReviewLayout,
		type TallPaneLayout,
		withLayout,
		withPlayhead,
	} from "#lib/components/review/export-view.ts";

	import ProcessingJobs from "#lib/components/review/player/ProcessingJobs.svelte";
	import TimelineDataMenu from "#lib/components/review/timeline-data/TimelineDataMenu.svelte";
	import { isWebUpload } from "@postpin-io/shared/logic/web-upload";
	import {
		readyShotThumbnails,
		shotThumbnailsPending,
		type ShotThumbnails,
	} from "@postpin-io/shared/types/ShotThumbnails";
	import { mergeShotUrls } from "./shots/shot-thumbnail-urls.ts";
	import { isJobRunning } from "#lib/job-status.ts";

	import { setShareContext, type ShareContext } from "./share-context.ts";
	import ScreeningButton from "#lib/components/screening/ScreeningButton.svelte";
	import UploadModal from "#lib/components/exports/UploadModal.svelte";
	import ExportUploadStatus from "#lib/components/exports/ExportUploadStatus.svelte";
	import UploadDropOverlay from "#lib/components/exports/UploadDropOverlay.svelte";
	import ScreeningRemote from "#lib/components/screening/ScreeningRemote.svelte";
	import EndScreeningDialog from "#lib/components/screening/EndScreeningDialog.svelte";
	import ScreeningFollowView from "#lib/components/screening/ScreeningFollowView.svelte";
	import { ScreeningFollower } from "#lib/components/screening/screening-follow.svelte.ts";
	import { connectShareLink } from "#lib/components/share-view/share-live.ts";
	import {
		requestStopScreening,
		restoreScreening,
		screening,
		stopScreening,
	} from "#lib/components/screening/screening.svelte.ts";
	import { beforeNavigate, goto } from "$app/navigation";
	import { page } from "$app/state";
	import { markersKey } from "./markers/marker-scope.ts";
	import { liveMarkers } from "./markers/live-markers.svelte.ts";

	interface Props {
		exportId: string;
		/** Team view: must match the export */
		projectId?: string;
		timelineId?: string;
		share?: ShareContext;
	}
	let { exportId, projectId, timelineId, share }: Props = $props();
	setShareContext(() => share);
	// Before any await: context can only be set while the component initializes.
	// Revealing a marker pauses on it, so its pointers are visible.
	const pointerSession = new PointerSession((marker) => {
		videoPaused = true;
		if (!pointersVisibleAt(marker, currentFrame)) seekToFrame(marker.frame);
	});
	setPointerSession(pointerSession);

	const shareToken = $derived(share?.token);

	// ⌘Z / ⌘⇧Z for marker actions, shared by the marker panel, its editor and the timeline
	const markerHistory = new MarkerHistory(() => ({ exportId, shareToken }));
	setMarkerHistory(markerHistory);

	// ─── Screening guests ───────────────────────────────────────────────────
	// While the screening of their link runs, guests have no video: the picture is on the big
	// screen, and their playhead follows the presenter's, so everybody is at the same frame.
	// Before and after it, the link is an ordinary share link.
	const follower = new ScreeningFollower(untrack(() => share?.live ?? null));
	// Every guest: deleting the link sends them away at once (see connectShareLink)
	$effect(() => {
		const token = shareToken;
		const screeningLink = !!share?.screening;
		const ongone = share?.ongone;
		if (!token) return;
		const link = connectShareLink(token, {
			screening: (message) => follower.receive(message),
			open: () => follower.heard(),
			gone: () => ongone?.(),
		});
		// Not while reconnecting: a phone coming back from standby reconnects first, and the
		// silence before isn't the presenter's. Until then the playhead moves on by the clock.
		const stale = screeningLink
			? setInterval(() => {
					if (!link.reconnecting) follower.checkStale();
				}, 1000)
			: undefined;
		return () => {
			clearInterval(stale);
			link.close();
		};
	});
	const following = $derived(!!share?.screening && follower.live);
	// The note greets the guest; the header button hides and shows it again
	let noteVisible = $state(true);

	const STORAGE_KEY = "postpin:export-panes";

	// Guests start with the defaults and never overwrite the team's saved sizes
	function loadLayout(): PaneLayout {
		if (share || typeof localStorage === "undefined") return defaultLayout();
		try {
			return parsePaneLayout(localStorage.getItem(STORAGE_KEY));
		} catch {
			return defaultLayout();
		}
	}

	let layout = $state<PaneLayout>(loadLayout());

	function saveLayout(key: keyof PaneLayout, event: CustomEvent<{ size: number }[]>) {
		if (share) return;
		const sizes = event.detail.map((pane) => pane.size);

		// The collapsed timeline's fixed size must not overwrite the saved layout
		if (key === "left" && timelineMode !== "full") return;
		layout[key] = normalizeSizes(sizes);

		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
		} catch (error) {
			console.error("Failed to save panel layout:", error);
		}
	}

	// ─── Tall layout (vertical video): the picture on the left, markers and timeline beside it ───
	const TALL_STORAGE_KEY = "postpin:export-panes:tall";
	const LAYOUT_PREFERENCES_KEY = "postpin:review-layout";

	function loadTallLayout(): TallPaneLayout {
		if (share || typeof localStorage === "undefined") return defaultTallLayout();
		try {
			return parseTallPaneLayout(localStorage.getItem(TALL_STORAGE_KEY));
		} catch {
			return defaultTallLayout();
		}
	}
	let tallLayout = $state<TallPaneLayout>(loadTallLayout());

	function saveTallLayout(key: keyof TallPaneLayout, event: CustomEvent<{ size: number }[]>) {
		if (share) return;
		// Panes that fill their column alone, or the collapsed timeline, aren't sizes worth keeping
		if (key === "main" && !tallSideVisible) return;
		if (key === "side" && (timelineMode !== "full" || !isMarkerVisible || !timelinePaneVisible))
			return;
		tallLayout[key] = normalizeSizes(event.detail.map((pane) => pane.size));
		try {
			localStorage.setItem(TALL_STORAGE_KEY, JSON.stringify(tallLayout));
		} catch (error) {
			console.error("Failed to save panel layout:", error);
		}
	}

	function loadLayoutPreferences(): LayoutPreferences {
		if (share || typeof localStorage === "undefined") return {};
		try {
			return parseLayoutPreferences(localStorage.getItem(LAYOUT_PREFERENCES_KEY));
		} catch {
			return {};
		}
	}
	let layoutPreferences = $state<LayoutPreferences>(loadLayoutPreferences());

	function setReviewLayout(next: ReviewLayout) {
		layoutPreferences = withLayout(layoutPreferences, pictureAspect, next);
		// Guests switch for this visit only, like their pane sizes
		if (share) return;
		try {
			localStorage.setItem(LAYOUT_PREFERENCES_KEY, JSON.stringify(layoutPreferences));
		} catch {
			// private mode or blocked storage: the choice just isn't remembered
		}
	}

	const isMarkerVisible = $derived(share?.markerPanelVisible ?? true);
	// Hidden while following: seeking there would only be undone by the presenter's playhead
	const isTimelineVisible = $derived((share?.timelinePanelVisible ?? true) && !following);
	// Phones and small tablets: video on top, marker panel below, no timeline
	const isMobile = new MediaQuery("max-width: 1023px");
	const showTimeline = $derived(isTimelineVisible && !isMobile.current);

	// A phone turned sideways: not just narrow and wide, which a small desktop window is too
	const isPhoneLandscape = new MediaQuery(
		"(orientation: landscape) and (max-height: 500px) and (pointer: coarse)",
	);
	// A phone turned sideways: the video fills the visible page (Safari's bars stay)
	const cssFullscreen = $derived(isPhoneLandscape.current);

	function toggleFullscreen() {
		// Leave real fullscreen, or enter it where the page may: desktop and Android, with our controls
		if (videoFullscreen || document.fullscreenEnabled) player?.toggleFullscreen();
		// iPhone: no fullscreen for elements, only for the video. The system player takes the whole
		// screen, without Safari's bars, but also without our controls and markers.
		else player?.enterNativeFullscreen();
	}

	const exportQuery = $derived(
		getExport(share ? { exportId, shareToken } : { projectId, timelineId, exportId }),
	);
	const processingJobsQuery = $derived(
		!share && exportQuery?.current?.media?.id
			? getProcessingJobs({ mediaId: exportQuery.current.media.id })
			: undefined,
	);

	const exp = $derived(await exportQuery);
	/**
	 * Markers can be added here: the panel is shown (share links may hide it) and the user may
	 * (a Viewer only reads them). Unknown while loading: no add button yet
	 */
	const canAddMarkers = $derived(isMarkerVisible && !!exp?.canCreateMarkers);
	const media = $derived(exp?.media);

	let isMounted = $state(false);
	// A render of the shot thumbnails that fails never publishes its generation; stop polling for
	// it at some point. Not state: only the polling interval reads it
	const SHOT_THUMBNAILS_MAX_WAIT = 5 * 60 * 1000;
	let shotThumbnailsWaitStart: number | null = null;
	let isLayoutReady = $state(false);

	// A boolean, so the refetches while processing don't count as a change and reset the layout
	const hasExport = $derived(!!exp);
	let isLoading = $derived(!hasExport || !isMounted || !isLayoutReady);
	// Guests without the marker panel: no markers at all (the server would answer 403)
	let allMarkers = $derived(
		isMarkerVisible ? await getMarkers(markersKey(exportId, shareToken)) : [],
	);
	// Team only: guests have no categories
	const creatableCategories = $derived(!share && projectId ? await getCategories(projectId) : []);
	let markers = $derived(
		markerFilter.apply(
			allMarkers,
			markerFilter.categoryIds(share ? undefined : projectId, creatableCategories),
			!shareToken,
		),
	);
	// Other tabs and reviewers: their marker changes show up without a reload. Same condition as
	// loading the markers; guests also need a name, the stream answers 401 without one.
	liveMarkers(() => ({
		exportId,
		shareToken,
		projectId,
		enabled: isMarkerVisible && (!share || !!share.guestName),
	}));
	const newMarkerColor = $derived(
		(creatableCategories.find((c) => c.id === defaultCategory.id) ?? creatableCategories[0])?.color,
	);
	let markerPanel = $state<MarkerPanel>();

	// ─── Pointers: shown on the picture for the selected markers the playhead is on ───
	let selectedMarkerIds = $state<string[]>([]);
	const selectedMarkers = $derived(allMarkers.filter((m) => selectedMarkerIds.includes(m.id)));
	const pointerMarkers = $derived(
		selectedMarkers.filter((m) => pointersVisibleAt(m, currentFrame)),
	);
	let videoSize = $state<{ width: number; height: number }>();
	// The probed size decides before anything plays; older uploads without it wait for the player
	const pictureAspect = $derived(
		media?.aspect ?? (videoSize?.height ? videoSize.width / videoSize.height : null),
	);
	const currentLayout = $derived(reviewLayout(pictureAspect, layoutPreferences));
	// Drawing ends when its marker can't be drawn on any more: deselected, playhead elsewhere, playing
	$effect(() => {
		const id = pointerSession.drawingMarkerId;
		if (!id) return;
		const marker = pointerMarkers.find((m) => m.id === id);
		if (!marker?.canUpdate || !videoPaused || viewMode !== "timeline") pointerSession.stopDrawing();
	});
	let uploadDialog = $state<UploadModal>();
	let originalUrl = $state<string | undefined>(undefined);
	let thumbnailUrl = $state<string | undefined>(undefined);

	// The export is refetched every second while processing; depending on these values instead of `media` keeps that
	// from signing new URLs, and so reloading the video, on every refetch
	const mediaId = $derived(media?.id);
	const mediaStatus = $derived(media?.status);
	const hasThumbnail = $derived(!!media?.thumbnail);
	const hasSeekSprites = $derived(!!media?.seekSprites);

	// The query 404s until the job published something, so only ask once the polled export says
	// it did. While the render runs, the job publishes how many images are ready.
	const publishedShots = $derived(media?.shotThumbnails as ShotThumbnails | null | undefined);
	const shotThumbnails = $derived(
		publishedShots && isTimelineVisible
			? getShotThumbnails({ mediaId: media!.id, shareToken, generation: publishedShots.generation })
			: undefined,
	);
	const shotsKey = $derived(publishedShots ? `${media!.id}:${publishedShots.generation}` : null);
	const shotsReady = $derived(publishedShots ? readyShotThumbnails(publishedShots) : 0);
	// More images are ready: ask the same query again; it shows the previous answer meanwhile.
	// Plain variable: only this effect reads it
	let askedFor: { key: string; ready: number } | null = null;
	$effect(() => {
		const key = shotsKey;
		const ready = shotsReady;
		untrack(() => {
			if (!key || !shotThumbnails) return void (askedFor = null);
			// the first answer of this generation is on its way already
			if (askedFor?.key === key && askedFor.ready !== ready) void shotThumbnails.refresh();
			askedFor = { key, ready };
		});
	});
	/** Per shot, null while its image is missing; the URLs of images already shown stay */
	let shotUrls = $state<(string | null)[] | undefined>();
	/** The same for the large images, for big tiles; undefined for renders without them */
	let largeShotUrls = $state<(string | null)[] | undefined>();
	let shotUrlsKey: string | null = null;
	$effect(() => {
		const urls = shotThumbnails?.current?.urls;
		const largeUrls = shotThumbnails?.current?.large?.urls;
		const key = shotsKey;
		untrack(() => {
			if (!key) {
				shotUrls = undefined;
				largeShotUrls = undefined;
				shotUrlsKey = null;
			} else if (urls) {
				const sameRender = shotUrlsKey === key;
				shotUrls = mergeShotUrls(sameRender ? shotUrls : undefined, urls);
				largeShotUrls = largeUrls
					? mergeShotUrls(sameRender ? largeShotUrls : undefined, largeUrls)
					: undefined;
				shotUrlsKey = key;
			}
		});
	});

	$effect(() => {
		const id = mediaId;
		const withThumbnail = hasThumbnail;
		const token = shareToken;

		if (!id || mediaStatus === "PENDING") {
			originalUrl = undefined;
			thumbnailUrl = undefined;
			return;
		}

		let cancelled = false;

		async function loadUrls() {
			try {
				// Guests only stream HLS: no original
				const original = token ? undefined : await getUrl({ mediaId: id!, type: "original" });

				const thumbnail = withThumbnail
					? await getUrl({ mediaId: id!, type: "thumbnail", shareToken: token })
					: undefined;

				if (!cancelled) {
					originalUrl = original;
					thumbnailUrl = thumbnail;
				}
			} catch (error) {
				console.error("Failed to load media URLs:", error);

				if (!cancelled) {
					originalUrl = undefined;
					thumbnailUrl = undefined;
				}
			}
		}

		void loadUrls();

		return () => {
			cancelled = true;
		};
	});

	onMount(() => {
		isMounted = true;

		const interval = setInterval(async () => {
			try {
				// The export carries the media status, proxies, thumbnail, seek sprites and shot thumbnails, so it
				// has to be refetched until processing is done. The media is marked COMPLETED as soon as it can play,
				// while the sprite and thumbnail jobs still run, so keep going until every job has finished too.
				// After the cuts changed, the shot thumbnails of the new generation are on their way. Read
				// from the refreshed export, so it ends exactly when that generation is published.
				const current = exportQuery.current?.media;
				const status = current?.status;
				const jobsRunning = processingJobsQuery?.current?.some(isJobRunning);
				const shotsPending = !!current && shotThumbnailsPending(current);
				if (!shotsPending) shotThumbnailsWaitStart = null;
				else shotThumbnailsWaitStart ??= Date.now();
				const awaitingShots =
					shotsPending && Date.now() - shotThumbnailsWaitStart! < SHOT_THUMBNAILS_MAX_WAIT;
				if (status === "PENDING" || status === "PROCESSING" || jobsRunning || awaitingShots) {
					await Promise.all([exportQuery.refresh(), processingJobsQuery?.refresh()]);
				}
			} catch (error) {
				console.error("Failed to refresh export:", error);
			}
		}, 1000);

		return () => {
			clearInterval(interval);
		};
	});

	// Mount Splitpanes first, then allow the page to become visible.
	$effect(() => {
		if (!hasExport || !isMounted) {
			isLayoutReady = false;
			return;
		}

		let cancelled = false;

		async function initializeLayout() {
			isLayoutReady = false;

			await tick();

			// Allow the browser to calculate the container dimensions.
			await new Promise<void>((resolve) => {
				requestAnimationFrame(() => resolve());
			});

			if (!cancelled) {
				isLayoutReady = true;
			}
		}

		void initializeLayout();

		return () => {
			cancelled = true;
		};
	});

	// The playhead survives a reload: the player resumes wherever videoPosition is when the video loads
	const PLAYHEAD_KEY = "postpin:playheads";
	function loadPlayhead(id: string): number {
		try {
			return parsePlayheads(localStorage.getItem(PLAYHEAD_KEY))[id] ?? 0;
		} catch {
			return 0;
		}
	}
	function savePlayhead(id: string, seconds: number) {
		try {
			const stored = parsePlayheads(localStorage.getItem(PLAYHEAD_KEY));
			localStorage.setItem(PLAYHEAD_KEY, JSON.stringify(withPlayhead(stored, id, seconds)));
		} catch (error) {
			console.error("Failed to save playhead position:", error);
		}
	}

	let videoPosition = $state(0);
	let videoPaused = $state(true);
	// The page component is reused when navigating between exports, so each one loads its own position
	let playheadExportId: string | undefined;
	$effect.pre(() => {
		const id = exportId;
		untrack(() => {
			if (playheadExportId !== undefined) savePlayhead(playheadExportId, videoPosition);
			playheadExportId = id;
			videoPaused = true;
			videoPosition = loadPlayhead(id);
		});
	});
	// Playback updates the position every frame; writing at most once a second is plenty
	let lastPlayheadSave = 0;
	$effect(() => {
		const seconds = videoPosition;
		const id = untrack(() => playheadExportId);
		if (!id || Date.now() - lastPlayheadSave < 1000) return;
		lastPlayheadSave = Date.now();
		savePlayhead(id, seconds);
	});
	// Catch the position since the last throttled write
	onMount(() => {
		const flush = () => {
			if (playheadExportId) savePlayhead(playheadExportId, videoPosition);
		};
		window.addEventListener("pagehide", flush);
		return () => {
			flush();
			window.removeEventListener("pagehide", flush);
		};
	});
	let videoPlaybackRate = $state(1);

	// A link to one marker (?marker=<id>, e.g. the plugin's "Open in the browser"): selects it and
	// pauses on it, once per marker, after the saved playhead position was loaded
	let linkedMarker: string | null = null;
	$effect(() => {
		const id = page.url.searchParams.get("marker");
		if (!id || id === linkedMarker || !snapshot) return;
		const marker = allMarkers.find((m) => m.id === id);
		if (!marker) return;
		linkedMarker = id;
		untrack(() => {
			selectedMarkerIds = [id];
			videoPaused = true;
			seekToFrame(marker.frame);
		});
	});

	// ─── Screening ──────────────────────────────────────────────────────────
	// While a screening of this export runs, the video plays in the presentation window and
	// this view is its remote control: the same player state, kept in step over the session.
	const session = $derived(
		!share && screening.session?.exportId === exportId ? screening.session : null,
	);
	let screeningQr = $state(false);
	// Desktop only, and not while presenting from here: the remote has no layouts
	const layoutSwitchable = $derived(!isMobile.current && !session);
	const toggleLayout = () => setReviewLayout(currentLayout === "tall" ? "wide" : "tall");

	// ─── Safe zones: a platform's UI over a vertical video, remembered per browser ───
	const SAFE_ZONE_KEY = "postpin:safe-zone";
	let safeZone = $state<SafeZone>(loadSafeZone());
	function loadSafeZone(): SafeZone {
		try {
			return parseSafeZone(localStorage.getItem(SAFE_ZONE_KEY));
		} catch {
			return "off";
		}
	}
	$effect(() => {
		const zone = safeZone;
		try {
			localStorage.setItem(SAFE_ZONE_KEY, zone);
		} catch {
			// private mode or blocked storage: the choice just isn't remembered
		}
	});
	// A screening shows the picture elsewhere: no local player to draw on
	const safeZoneOffered = $derived(safeZoneAvailable(pictureAspect) && !session && !following);
	// Landscape exports keep the choice for the next vertical one, without drawing it
	const shownSafeZone = $derived(safeZoneOffered ? safeZone : "off");
	// With an overlay the picture sits in a 9:16 phone screen: the panes size for that shape
	const screenAspect = $derived(shownSafeZone !== "off" ? SCREEN_ASPECT : undefined);
	const displayAspect = $derived(screenAspect ?? pictureAspect);
	// The screening belongs to this view. A reload keeps it: the window plays on and the view
	// finds it again. Leaving the view or switching the export ends it, after asking.
	$effect(() => {
		const id = exportId;
		if (!share) untrack(() => restoreScreening(id));
		return () => {
			if (screening.session?.exportId === id) stopScreening();
		};
	});
	beforeNavigate((navigation) => {
		// willUnload: reload, closed tab, another site. Nothing to ask there (see ScreeningSession)
		if (!session || navigation.willUnload || !navigation.to) return;
		const to = navigation.to.url;
		if (to.pathname === navigation.from?.url.pathname) return;
		navigation.cancel();
		requestStopScreening(() => void goto(to));
	});
	$effect(() => {
		const s = session;
		if (!s) return;
		untrack(() => {
			// Found again after a reload: the window's first report says where the screening is
			if (s.restored) return;
			// A screening starts at the beginning, where the QR code stands in front of the video
			videoPosition = 0;
			videoPaused = true;
			videoPlaybackRate = 1;
			screeningQr = false;
		});
		s.onStatus = (state) => {
			videoPosition = state.time;
			videoPaused = state.paused;
			videoPlaybackRate = state.rate;
			videoMuted = state.muted;
			videoQuality = state.quality;
		};
		return () => {
			s.onStatus = undefined;
			// the local player takes over where the screening stopped, but doesn't start playing
			videoPaused = true;
		};
	});
	// The guest's playhead, every frame, from the presenter's last report and the clock
	$effect(() => {
		if (!following) return;
		untrack(() => {
			// When the screening ends, the video appears where it stopped, without starting
			videoPaused = true;
			videoPlaybackRate = 1;
		});
		let frame = requestAnimationFrame(function follow() {
			const end = snapshot
				? secondsAtFrame(snapshot.startFrameIndex + snapshot.durationFrameCount - 1, snapshot)
				: undefined;
			videoPosition = follower.position(end) ?? videoPosition;
			frame = requestAnimationFrame(follow);
		});
		return () => cancelAnimationFrame(frame);
	});
	// After the effect above, so the first push already starts at the beginning
	$effect(() => {
		session?.push(
			{
				time: videoPosition,
				paused: videoPaused,
				rate: videoPlaybackRate,
				muted: videoMuted,
				quality: videoQuality,
				qr: screeningQr,
			},
			snapshot ? snapshot.frameRate.fpsDenominator / snapshot.frameRate.fpsNumerator : 1 / 25,
		);
	});

	let timeline = $state<Timeline>();
	let shortcutsModal = $state<KeyboardShortcutsModal>();
	// Set in the timeline with I and O, used by the marker panel for the next marker
	let inOut = $state<InOut>({ in: null, out: null });

	// Single global keyboard handler. Shortcuts work wherever focus is, except while typing or
	// inside modals. Components with their own shortcuts (MarkerPanel) skip the same targets.
	// first-review: played and paused again, by button or key, so there is a frame to mark
	let playedSincePause = false;
	$effect(() => {
		if (!videoPaused) playedSincePause = true;
		else if (playedSincePause) {
			playedSincePause = false;
			signalGuide("first-review", "play");
		}
	});

	function onGlobalKeyDown(event: KeyboardEvent) {
		// The presenter plays and seeks
		if (following) return;
		handleReviewShortcut(event, {
			timeline,
			player,
			// Like the play button: in the shot grid there's no player, so play goes back to the video
			togglePlayback: () => {
				if (viewMode === "shot-grid") {
					viewMode = "timeline";
					videoPaused = false;
					return;
				}
				videoPaused = !videoPaused;
				if (videoPaused) videoPlaybackRate = 1;
			},
			showShortcuts: () => shortcutsModal?.open(),
			toggleLayout: layoutSwitchable ? toggleLayout : undefined,
			cycleSafeZone:
				safeZoneOffered && viewMode === "timeline"
					? () => (safeZone = nextSafeZone(safeZone))
					: undefined,
			// Like the button in the menu bar, which only shows with the timeline and outside fullscreen
			toggleShotGrid:
				showTimeline && !videoFullscreen && !cssFullscreen
					? () => {
							viewMode = viewMode === "timeline" ? "shot-grid" : "timeline";
							if (viewMode === "shot-grid") videoPaused = true;
						}
					: undefined,
		});
	}

	// From the awaited export like `exp`/`media`: `.current` is set outside the navigation's async
	// batch, so after a quick switch it could still belong to the previous export
	const snapshot = $derived(exp?.timelineSnapshot as TimelineSnapshot | undefined);
	// Absolute timeline frame, like marker frames
	// Played to the end, the video's time is its duration: one frame past the last, where no marker
	// may go
	const currentFrame = $derived(
		snapshot
			? Math.min(
					frameAtSeconds(videoPosition, snapshot),
					snapshot.startFrameIndex + Math.max(snapshot.durationFrameCount, 1) - 1,
				)
			: 0,
	);
	// Phones held upright with a vertical video: the picture fills the screen, controls over it
	const vertical = $derived(
		!!snapshot &&
			isVerticalLayout({
				phonePortrait: isMobile.current && !isPhoneLandscape.current,
				aspect: pictureAspect,
				screening: !!session || following,
			}),
	);
	const seekToFrame = (frame: number) => {
		if (snapshot && !following) videoPosition = secondsAtFrame(frame, snapshot);
	};

	// HLS as soon as one rendition is ready, the original until then
	const hlsReady = $derived(
		media?.proxies.some((proxy) => proxy.status === "COMPLETED" && proxy.hasHls) ?? false,
	);
	const videoSource = $derived<VideoSource | undefined>(
		media && hlsReady
			? {
					src: `/media/${media.id}/master.m3u8${shareToken ? `?share=${encodeURIComponent(shareToken)}` : ""}`,
					type: HLS,
				}
			: originalUrl
				? { src: originalUrl, type: "video/mp4" }
				: undefined,
	);

	const QUALITY_KEY = "postpin:video-quality";
	let videoQuality = $state<number | "auto">(loadQuality());

	function loadQuality(): number | "auto" {
		try {
			return parseQuality(localStorage.getItem(QUALITY_KEY));
		} catch {
			return "auto";
		}
	}

	$effect(() => {
		const quality = videoQuality;
		try {
			localStorage.setItem(QUALITY_KEY, String(quality));
		} catch {
			// private mode or blocked storage: the choice just isn't remembered
		}
	});

	// Only ask once the export says the sprites exist: the query 404s before. No `.catch()` on the
	// query here: inside an async derived it trips a Svelte invariant ("Batch has scheduled effects")
	const spriteInfo = $derived(
		mediaId && hasSeekSprites ? await getSeekSprites({ mediaId, shareToken }) : null,
	);
	// ─── Subtitles: a track over the video, picked in the player settings ───
	// The same argument as the server's refresh after an import ({ exportId } for members): an
	// undefined shareToken would make it another query, which the refresh never reaches
	const subtitleTracks = $derived(
		media ? await getSubtitleTracks(shareToken ? { exportId, shareToken } : { exportId }) : [],
	);
	// Remembered per browser: on or off, and the name of the track, so the next export with a track
	// of that name (or with any, if not) shows its subtitles as well
	const SUBTITLES_KEY = "postpin:subtitles";
	let subtitleChoice = $state<{ on: boolean; name: string | null }>(loadSubtitleChoice());
	function loadSubtitleChoice(): { on: boolean; name: string | null } {
		try {
			const raw = JSON.parse(localStorage.getItem(SUBTITLES_KEY) ?? "null") as unknown;
			if (raw && typeof raw === "object" && "on" in raw) {
				const { on, name } = raw as { on: unknown; name: unknown };
				return { on: on === true, name: typeof name === "string" ? name : null };
			}
		} catch {
			// unreadable or blocked: subtitles start off
		}
		return { on: false, name: null };
	}
	$effect(() => {
		const choice = JSON.stringify(subtitleChoice);
		try {
			localStorage.setItem(SUBTITLES_KEY, choice);
		} catch {
			// private mode or blocked storage: the choice just isn't remembered
		}
	});
	const subtitleTrack = $derived(
		subtitleChoice.on
			? (subtitleTracks.find((t) => t.name === subtitleChoice.name) ?? subtitleTracks[0] ?? null)
			: null,
	);
	function pickSubtitleTrack(id: string | null) {
		const track = subtitleTracks.find((t) => t.id === id);
		subtitleChoice = track ? { on: true, name: track.name } : { ...subtitleChoice, on: false };
	}

	const seekThumbnails = $derived(
		spriteInfo?.seekSprites ? seekThumbnailTiles(spriteInfo.seekSprites, spriteInfo.urls) : [],
	);

	let viewMode: "shot-grid" | "timeline" = $state("timeline");
	// The shot grid needs the timeline's space: back to the video on phones
	$effect(() => {
		if (isMobile.current) viewMode = "timeline";
	});

	const TIMELINE_MODE_KEY = "postpin:timeline-mode";
	function loadTimelineMode(): TimelineMode {
		if (typeof localStorage === "undefined") return "full";
		return parseTimelineMode(localStorage.getItem(TIMELINE_MODE_KEY));
	}
	let timelineMode = $state<TimelineMode>(loadTimelineMode());
	$effect(() => {
		try {
			localStorage.setItem(TIMELINE_MODE_KEY, timelineMode);
		} catch (error) {
			console.error("Failed to save timeline mode:", error);
		}
	});
	const timelinePaneVisible = $derived(isTimelineVisible && timelineMode !== "hidden");
	let timelineCollapsedHeight = $state(0);
	// Height of the column the timeline shares: under the video (wide) or under the markers (tall)
	let leftPanesHeight = $state(0);
	// The tall layout's side column: without markers and timeline the video takes the whole width
	const tallSideVisible = $derived(isMarkerVisible || timelinePaneVisible);
	let tallAreaWidth = $state(0);
	let tallAreaHeight = $state(0);
	// Below the picture: the menu bar, about two button rows, unless it sits in the side column
	const MENU_BAR_HEIGHT = 48;
	const tallVideoSize = $derived(
		tallLayout.main?.[0] ??
			tallVideoPercent(
				displayAspect,
				{ width: tallAreaWidth, height: tallAreaHeight },
				tallSideVisible ? 0 : MENU_BAR_HEIGHT,
			),
	);
	// The compact timeline gets exactly the space it needs, in percent of the pane column
	// The tall layout's menu bar sits on top of the timeline, in the same pane
	const sideMenuBarShown = $derived(
		currentLayout === "tall" &&
			tallSideVisible &&
			!!media &&
			!!snapshot &&
			!following &&
			!cssFullscreen,
	);
	let sideMenuBarHeight = $state(0);
	const collapsedPercent = $derived(
		timelineMode === "compact" && leftPanesHeight > 0 && timelineCollapsedHeight > 0
			? Math.min(
					((timelineCollapsedHeight + (sideMenuBarShown ? sideMenuBarHeight : 0)) /
						leftPanesHeight) *
						100,
					85,
				)
			: undefined,
	);
	let player = $state<VideoPlayer>();
	let videoFullscreen = $state(false);
	let videoQualities = $state<number[]>([]);
	let videoMuted = $state(false);

	const VOLUME_KEY = "postpin:video-volume";
	let videoVolume = $state(loadVolume());

	function loadVolume(): number {
		try {
			const raw = Number(localStorage.getItem(VOLUME_KEY) ?? 1);
			return Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 1;
		} catch {
			return 1;
		}
	}

	$effect(() => {
		const volume = videoVolume;
		try {
			localStorage.setItem(VOLUME_KEY, String(volume));
		} catch {
			// private mode or blocked storage: the volume just isn't remembered
		}
	});
</script>

<!-- The share page sets its own title -->
{#if !share}
	<PageMeta title={exp?.name ?? "Export"} description="Watch this export and review its markers." />
{/if}

<svelte:window onkeydown={onGlobalKeyDown} />
<MarkerHistoryNotice history={markerHistory} />

<KeyboardShortcutsModal
	bind:this={shortcutsModal}
	share={!!share}
	markers={!isMarkerVisible ? "none" : canAddMarkers ? "edit" : "read"}
/>

{#if !share}<EndScreeningDialog />{/if}
{#if !share}
	{#if projectId && timelineId && exp?.canUpload}
		<!-- A new version of the cut, dropped right where it is reviewed: into the same timeline -->
		<UploadModal bind:this={uploadDialog} {projectId} {timelineId} />
		<UploadDropOverlay videoOnly ondropped={(file) => uploadDialog?.open(file)}>
			It becomes a new export of this timeline. This export stays as it is.
		</UploadDropOverlay>
	{/if}
{/if}

<!-- The three areas of the review, rendered by the desktop split panes and the phone layout -->
<!-- Under the video, or above the timeline in the tall layout -->
{#snippet menuBar()}
	<VideoMenuBar
		{markers}
		timing={snapshot!}
		durationFrames={snapshot!.durationFrameCount}
		thumbnails={seekThumbnails}
		bind:currentTime={videoPosition}
		bind:paused={videoPaused}
		bind:playbackRate={videoPlaybackRate}
		bind:quality={videoQuality}
		bind:viewMode
		bind:timelineMode
		bind:safeZone
		safeZoneAvailable={safeZoneOffered}
		safeZoneUnavailable={session || following ? "Not during a screening" : undefined}
		subtitleTracks={session || following ? [] : subtitleTracks}
		bind:subtitleTrack={() => subtitleTrack?.id ?? null, pickSubtitleTrack}
		timelineControls={showTimeline}
		timelineHidden={timelineMode === "hidden"}
		mobile={isMobile.current}
		mobileLandscape={isPhoneLandscape.current}
		qualities={session ? session.qualities : videoQualities}
		muted={videoMuted}
		bind:volume={videoVolume}
		volumeAvailable={!session}
		playerAvailable={viewMode === "timeline" && (!!player || !!session)}
		fullscreen={videoFullscreen || cssFullscreen}
		fullscreenActive={videoFullscreen}
		onToggleMute={() => (session ? (videoMuted = !videoMuted) : player?.toggleMute())}
		onFullscreen={session ? undefined : toggleFullscreen}
		onCreateMarker={canAddMarkers ? () => void markerPanel?.createMarkerAtPlayhead() : undefined}
		markerColor={newMarkerColor}
		status={jobStatus}
		menu={timelineDataMenu}
	/>
{/snippet}
{#snippet jobStatus()}
	{#if media && processingJobsQuery?.current?.length}
		<ProcessingJobs jobs={processingJobsQuery.current} variant="compact" />
	{/if}
{/snippet}
{#snippet timelineDataMenu({
	btnSize,
	iconSize,
	mobile,
}: {
	btnSize: string;
	iconSize: number;
	mobile: boolean;
})}
	<!-- Only with something to do in it: a Viewer neither changes cuts nor imports anything -->
	{#if media && snapshot && !share && (exp?.canChangeCuts || exp?.canImportMarkers || exp?.canEditSubtitles)}
		{@const webUpload = isWebUpload(snapshot)}
		<TimelineDataMenu
			{exportId}
			cuts={webUpload
				? {
						level: snapshot.metadata.cutLevel,
						detected: !!media.hasSceneScores,
						canChange: !!exp?.canChangeCuts,
						from: snapshot.metadata.cutsFrom ?? null,
						clipCount: snapshot.tracks
							.filter((t) => t.type === "video")
							.reduce((n, t) => n + t.clips.length, 0),
						trackCount: snapshot.tracks.length,
						error: exp?.cutList?.error ?? null,
					}
				: null}
			canImportMarkers={!!exp?.canImportMarkers}
			canEditSubtitles={!!exp?.canEditSubtitles}
			{subtitleTracks}
			ready={media.status === "COMPLETED"}
			frameRate={snapshot.frameRate}
			importedMarkers={exp?.importedMarkers ?? null}
			onchanged={async () => {
				// brings the new generation; polling runs until it is published
				await exportQuery.refresh();
			}}
			{btnSize}
			{iconSize}
			{mobile}
		/>
	{/if}
{/snippet}

{#snippet videoArea(compact = false, withMenuBar = true)}
	<div class="flex min-h-0 flex-col {compact ? '' : 'h-full'}">
		{#if !media}
			<p>Nothing uploaded yet.</p>
		{:else}
			{#snippet overlay()}
				<!-- The vertical layout's own buttons stand where the app's would: only the safe area -->
				{#if shownSafeZone !== "off"}<SafeZoneOverlay
						zone={shownSafeZone}
						minimal={vertical}
					/>{/if}
				{#if subtitleTrack}<SubtitleOverlay
						cues={subtitleTrack.cues}
						time={videoPosition}
						{videoSize}
						raised={vertical}
					/>{/if}
				<PointerOverlay markers={pointerMarkers} scope={{ exportId, shareToken }} {videoSize} />
				{#if share?.note && noteVisible}
					<NoteOverlay note={share.note} onclose={() => (noteVisible = false)} />
				{/if}
			{/snippet}
			<!-- Phones: the picture's own shape, so vertical video isn't a sliver in a 16:9 box. At most
			60% of the screen high, the markers below stay in reach; the player pillarboxes the rest -->
			<div
				class={compact
					? // Following: no picture to keep in shape, the live panel takes the room it needs
						following
						? "w-full"
						: "max-h-[60dvh] w-full overflow-hidden"
					: "min-h-0 flex-1 overflow-hidden"}
				style:aspect-ratio={compact && !following ? (displayAspect ?? 16 / 9) : undefined}
			>
				{#if following && snapshot}
					<ScreeningFollowView
						timing={snapshot}
						durationFrames={snapshot.durationFrameCount}
						currentTime={videoPosition}
						paused={follower.paused}
						rate={follower.rate}
						{markers}
						{compact}
						onCreateMarker={canAddMarkers
							? () => void markerPanel?.createMarkerAtPlayhead()
							: undefined}
						onQuickMarker={canAddMarkers ? () => markerPanel?.createQuickMarker() : undefined}
						markerColor={newMarkerColor}
					/>
				{:else if viewMode === "shot-grid" && snapshot}
					<!-- The barcode belongs to the timeline panel: guests only get it with that panel -->
					{@const barcode =
						media && isTimelineVisible
							? await getMovieBarcode({ mediaId: media.id, shareToken })
							: null}
					<ShotGrid
						{snapshot}
						thumbnailUrls={shotUrls}
						largeThumbnailUrls={largeShotUrls}
						blurhashes={publishedShots?.blurhashes}
						thumbnailWidth={shotThumbnails?.current?.width}
						largeThumbnailWidth={shotThumbnails?.current?.large?.width}
						thumbnailAspect={shotThumbnails?.current?.height
							? shotThumbnails.current.width / shotThumbnails.current.height
							: undefined}
						{currentFrame}
						{barcode}
						onSeek={seekToFrame}
					/>
				{:else if session}
					<ScreeningRemote {session} bind:qr={screeningQr} />
				{:else if media.status !== "PENDING" && videoSource && snapshot}
					<!-- A fresh player when the source switches between the original and HLS -->
					{#key videoSource.type}
						<VideoPlayer
							bind:this={player}
							source={videoSource}
							poster={thumbnailUrl}
							posterBlurhash={media.thumbnail?.blurhash}
							aspectRatio={media.original.width && media.original.height
								? media.original.width / media.original.height
								: undefined}
							timing={snapshot}
							bind:currentTime={videoPosition}
							bind:paused={videoPaused}
							bind:playbackRate={videoPlaybackRate}
							bind:quality={videoQuality}
							bind:qualities={videoQualities}
							bind:muted={videoMuted}
							bind:volume={videoVolume}
							bind:fullscreen={videoFullscreen}
							{cssFullscreen}
							bind:videoSize
							fullscreenControls={menuBar}
							{overlay}
							{screenAspect}
							{seekThumbnails}
						/>
					{/key}
				{:else if viewMode !== "shot-grid" && media.status !== "FAILED"}
					{#if processingJobsQuery?.current?.length}
						<ProcessingJobs jobs={processingJobsQuery.current} variant="inline" />
					{:else}
						<div class="flex h-full items-center justify-center" role="status" aria-live="polite">
							<LoadingAnimation class="size-24" />
						</div>
					{/if}
				{/if}
			</div>
			<!-- Following: no controls, the presenter has them -->
			{#if withMenuBar && snapshot && !cssFullscreen && !following}
				{@render menuBar()}
			{/if}
		{/if}
	</div>
{/snippet}

{#snippet timelineArea()}
	{#if snapshot}
		<Timeline
			bind:this={timeline}
			canMark={canAddMarkers}
			snapshot={snapshot!}
			{markers}
			mode={timelineMode}
			bind:inOut
			onCollapsedHeight={(height) => (timelineCollapsedHeight = height)}
			onmarkerclick={(id) => markerPanel?.setSelectedMarkerId(id)}
			selectedMarkerId={selectedMarkerIds.length === 1 ? selectedMarkerIds[0] : null}
			{subtitleTracks}
			bind:videoPositionSeconds={videoPosition}
			bind:paused={videoPaused}
			bind:playbackRate={videoPlaybackRate}
		/>
	{/if}
{/snippet}

{#snippet markerArea(columns = false)}
	<MarkerPanel
		bind:this={markerPanel}
		bind:selectedMarkerIds
		{exportId}
		mobile={isMobile.current}
		{columns}
		addButtonPlace={vertical
			? "at the bottom right"
			: columns
				? "above the timeline"
				: "under the video"}
		{currentFrame}
		{inOut}
		onrangeused={() => (inOut = { in: null, out: null })}
		onseek={seekToFrame}
		startFrame={snapshot!.startFrameIndex}
		frameRate={snapshot!.frameRate}
		frameCount={snapshot!.durationFrameCount}
		exportName={exp?.name}
		location={exp?.location}
		{videoSource}
		readOnly={!!exp && !exp.canCreateMarkers}
	/>
{/snippet}

<!-- The vertical layout's parts: the page header over the picture, the player without its bar -->
{#snippet verticalHeader()}
	{#if share}
		{@render shareHeader(share, true)}
	{:else}
		<Header overlay />
	{/if}
{/snippet}
{#snippet verticalVideo()}
	{@render videoArea(false, false)}
{/snippet}
{#snippet verticalMarkers()}
	{@render markerArea()}
{/snippet}
{#snippet verticalSettings({ btnSize, iconSize }: { btnSize: string; iconSize: number })}
	<PlaybackSettings
		bind:quality={videoQuality}
		qualities={videoQualities}
		bind:safeZone
		safeZoneUnavailable={safeZoneOffered ? undefined : "Only for vertical video"}
		{subtitleTracks}
		bind:subtitleTrack={() => subtitleTrack?.id ?? null, pickSubtitleTrack}
		bind:volume={videoVolume}
		volumeUnavailable="Use your phone's buttons"
		muted={videoMuted}
		onToggleMute={() => player?.toggleMute()}
		{btnSize}
		{iconSize}
		mobile
	/>
{/snippet}

{#snippet layoutToggle()}
	{#if layoutSwitchable && hasExport}
		<LayoutToggle layout={currentLayout} onchange={setReviewLayout} />
	{/if}
{/snippet}

{#snippet shareHeader(share: ShareContext, overlay = false)}
	<ShareHeader
		exportName={share.exportName}
		guestName={share.guestName}
		hasNote={!!share.note}
		bind:noteVisible
		actions={layoutToggle}
		{overlay}
	/>
{/snippet}

{#if isLoading}
	<div class="flex h-full min-h-0 flex-col overflow-hidden">
		{#if share}
			{@render shareHeader(share)}
		{:else}
			<Header />
		{/if}
		<div
			class=" flex h-full min-h-0 flex-1 items-center justify-center"
			role="status"
			aria-live="polite"
		>
			<div
				class="flex w-full max-w-sm flex-col items-center gap-4 rounded-2xl border border-base-300 bg-base-100 px-8 py-10 text-center shadow-lg"
			>
				<LoadingAnimation class="size-24" />

				<div>
					<p class="text-lg font-semibold">Loading export</p>

					<p class="mt-1 text-sm text-base-content/70">
						Please wait while we get everything ready.
					</p>
				</div>
			</div>
		</div>
	</div>
{:else}
	<div class="flex h-full min-h-0 flex-col overflow-hidden">
		{#if vertical}
			<!-- the vertical layout lays the header over the picture -->
		{:else if share}
			{@render shareHeader(share)}
		{:else}
			<Header onshowshortcuts={() => shortcutsModal?.open()}>
				{#snippet actions()}
					{@render layoutToggle()}
					{#if projectId && timelineId}
						<ScreeningButton
							ids={{ projectId, timelineId, exportId }}
							ready={hlsReady && !!snapshot}
						/>
					{/if}
				{/snippet}
			</Header>
		{/if}
		<!-- An interrupted upload has no timeline yet. The marker panel needs its frame range. -->
		{#if !snapshot}
			<div class="flex min-h-0 flex-1 items-center justify-center" role="status">
				{#if !media}
					<p>Nothing uploaded yet.</p>
				{:else if media.status === "COMPLETED"}
					<p>Timeline data is unavailable for this export.</p>
				{:else}
					<ExportUploadStatus
						{exportId}
						{media}
						processingStep={null}
						clientUpload={media.clientUpload}
						canUpload={exp?.canUpload ?? false}
					/>
				{/if}
			</div>
		{:else if vertical}
			<div class="min-h-0 flex-1">
				<VerticalReview
					header={verticalHeader}
					video={verticalVideo}
					markerList={isMarkerVisible ? verticalMarkers : undefined}
					settings={verticalSettings}
					status={jobStatus}
					{markers}
					timing={snapshot}
					durationFrames={snapshot.durationFrameCount}
					bind:currentTime={videoPosition}
					bind:paused={videoPaused}
					thumbnails={seekThumbnails}
					playerAvailable={!!player}
					onCreateMarker={canAddMarkers ? () => void markerPanel?.createQuickMarker() : undefined}
					onCreateMarkerWithNote={canAddMarkers
						? () => void markerPanel?.createMarkerWithNote()
						: undefined}
					markerColor={newMarkerColor}
					onOpenMarker={(id) => markerPanel?.openMarker(id)}
					onFullscreen={toggleFullscreen}
					fullscreenActive={videoFullscreen}
				/>
			</div>
		{:else if isMobile.current}
			<!-- Phones: the video stays on top, the marker panel below scrolls on its own -->
			<div class="flex min-h-0 flex-1 flex-col">
				<div class="shrink-0">
					{@render videoArea(true)}
				</div>
				{#if isMarkerVisible}
					<div class="flex min-h-0 flex-1 flex-col overflow-hidden border-t border-base-300">
						{@render markerArea()}
					</div>
				{/if}
			</div>
		{:else if currentLayout === "tall"}
			<!-- Vertical video: the picture takes the full height on the left; markers (list and
			editor side by side) and the timeline share the column beside it -->
			<div
				class="flex min-h-0 flex-1"
				bind:clientWidth={tallAreaWidth}
				bind:clientHeight={tallAreaHeight}
			>
				<Splitpanes
					theme="daisy-theme"
					class="min-h-0 flex-1"
					on:resized={(event) => saveTallLayout("main", event)}
				>
					<Pane
						size={tallSideVisible ? tallVideoSize : 100}
						minSize={tallSideVisible ? 15 : 100}
						maxSize={tallSideVisible ? 70 : 100}
						class="overflow-hidden"
					>
						<!-- With a side column the menu bar goes there, above the timeline -->
						{@render videoArea(false, !tallSideVisible)}
					</Pane>
					{#if tallSideVisible}
						<Pane size={100 - tallVideoSize} minSize={30} class="overflow-hidden">
							<div class="flex h-full flex-col" bind:clientHeight={leftPanesHeight}>
								<Splitpanes
									theme="daisy-theme"
									horizontal
									class="min-h-0 flex-1"
									on:resized={(event) => saveTallLayout("side", event)}
								>
									{#if isMarkerVisible}
										<Pane
											size={!timelinePaneVisible
												? 100
												: collapsedPercent !== undefined
													? 100 - collapsedPercent
													: tallLayout.side[0]}
											minSize={timelinePaneVisible ? 20 : 100}
											class="flex flex-col overflow-hidden"
										>
											{@render markerArea(true)}
										</Pane>
									{/if}
									{#if timelinePaneVisible}
										<Pane
											size={!isMarkerVisible ? 100 : (collapsedPercent ?? tallLayout.side[1])}
											minSize={!isMarkerVisible ? 100 : (collapsedPercent ?? 10)}
											maxSize={!isMarkerVisible ? 100 : (collapsedPercent ?? 80)}
											class="flex flex-col overflow-hidden"
										>
											{#if sideMenuBarShown}
												<div
													class="shrink-0 border-b border-base-300"
													bind:clientHeight={sideMenuBarHeight}
												>
													{@render menuBar()}
												</div>
											{/if}
											<div class="min-h-0 flex-1">{@render timelineArea()}</div>
										</Pane>
									{/if}
								</Splitpanes>
								{#if sideMenuBarShown && !timelinePaneVisible}
									<!-- No timeline to sit on: at the bottom, under the markers -->
									{@render menuBar()}
								{/if}
							</div>
						</Pane>
					{/if}
				</Splitpanes>
				{#if isTimelineVisible && timelineMode === "hidden"}
					<!-- Not shown, but still mounted: the keyboard shortcuts step through cuts and frames with it -->
					<div class="hidden">{@render timelineArea()}</div>
				{/if}
			</div>
		{:else}
			<Splitpanes
				theme="daisy-theme"
				class="min-h-0 flex-1"
				on:resized={(event) => saveLayout("main", event)}
			>
				<!-- Main content; without the marker panel the video column takes the full width -->
				<Pane
					size={isMarkerVisible ? layout.main[0] : 100}
					minSize={isMarkerVisible ? 25 : 100}
					class="overflow-auto"
				>
					<div class="h-full" bind:clientHeight={leftPanesHeight}>
						<Splitpanes
							theme="daisy-theme"
							horizontal
							on:resized={(event) => saveLayout("left", event)}
						>
							<!-- Video and jobs; without the timeline panel the video takes the full height -->
							<Pane
								size={!timelinePaneVisible
									? 100
									: collapsedPercent !== undefined
										? 100 - collapsedPercent
										: layout.left[0]}
								minSize={timelinePaneVisible ? 15 : 100}
								class="overflow-auto"
							>
								{@render videoArea()}
							</Pane>

							<!-- Timeline panel -->
							{#if timelinePaneVisible}
								<Pane
									size={collapsedPercent ?? layout.left[1]}
									minSize={collapsedPercent ?? 10}
									maxSize={collapsedPercent ?? 100}
									class="overflow-hidden"
								>
									{@render timelineArea()}
								</Pane>
							{/if}
						</Splitpanes>
						{#if isTimelineVisible && timelineMode === "hidden"}
							<!-- Not shown, but still mounted: the keyboard shortcuts step through cuts and frames with it -->
							<div class="hidden">{@render timelineArea()}</div>
						{/if}
					</div>
				</Pane>

				<!-- Marker panel -->
				{#if isMarkerVisible}
					<Pane
						size={layout.main[1]}
						minSize={25}
						maxSize={50}
						class="flex flex-col overflow-hidden"
					>
						{@render markerArea()}
					</Pane>
				{/if}
			</Splitpanes>
		{/if}
	</div>
{/if}
