<script lang="ts" module>
	import Play from "@lucide/svelte/icons/play";
	import Pause from "@lucide/svelte/icons/pause";
	export const HLS = "application/vnd.apple.mpegurl";

	export type VideoSource = {
		src: string;
		type: typeof HLS | "video/mp4";
	};
</script>

<script lang="ts">
	import { untrack, type Snippet } from "svelte";
	import { SvelteMap } from "svelte/reactivity";
	import { fade } from "svelte/transition";
	import LoadingAnimation from "#lib/components/layout/LoadingAnimation.svelte";
	import { renditionQuality } from "@postpin-io/shared/media/hls";
	import { blurhashDataUrl } from "#lib/components/media/blurhash.ts";
	import type { FrameTiming } from "@postpin-io/shared/logic/timecode";
	import type { OmakasePlayer } from "@byomakase/omakase-player";
	import type Hls from "hls.js";
	import { completion } from "./omakase.ts";
	// Inlined as a data: URL: a stylesheet fetched separately would show the black box until it arrives
	import omakaseChromeCss from "./omakase-chrome.css?inline";
	import type { ThumbnailImage } from "#lib/components/review/export-view.ts";
	import { seekTileAt, tilePictureRect } from "./seek-previews.ts";

	let {
		source,
		poster,
		posterBlurhash,
		aspectRatio,
		timing,
		currentTime = $bindable(0),
		paused = $bindable(true),
		playbackRate = $bindable(1),
		quality = $bindable<number | "auto">("auto"),
		qualities = $bindable<number[]>([]),

		muted = $bindable(false),
		volume = $bindable(1),
		fullscreen = $bindable(false),
		videoSize = $bindable<{ width: number; height: number }>(),
		cssFullscreen = false,
		fullscreenControls,
		overlay,
		screenAspect,
		seekThumbnails = [],
	}: {
		source: VideoSource;
		poster?: string;
		/** Blurhash of the poster: shown until the poster or a frame of the video is there */
		posterBlurhash?: string | null;
		/** Width / height of the picture, so the placeholder is letterboxed like the video */
		aspectRatio?: number;
		timing: FrameTiming;
		currentTime?: number;
		paused?: boolean;
		playbackRate?: number;
		/** Rendition height to lock to, or "auto" */
		quality?: number | "auto";
		/** Rendition heights available once the playlist has loaded */
		qualities?: number[];
		muted?: boolean;
		/** 0 to 1; muting leaves it as it is */
		volume?: number;
		fullscreen?: boolean;
		/** Intrinsic size of the video once known: overlays find the picture inside the letterbox */
		videoSize?: { width: number; height: number };
		/** Covers the viewport with CSS: where the Fullscreen API is missing (iPhone) or on a phone turned sideways */
		cssFullscreen?: boolean;
		/** Control bar shown over the video while in fullscreen, where the page's own bar is out of view */
		fullscreenControls?: Snippet;
		/** Drawn over the video (also in fullscreen), e.g. the share-link note */
		overlay?: Snippet;
		/**
		 * Width / height of a phone screen to fit the picture into, as the platform would (safe-zone
		 * overlays): the video and the overlay then share that box, letterboxed in black
		 */
		screenAspect?: number;
		/** Seek sprites: while a seek waits for the network, the picture shows the tile of its target */
		seekThumbnails?: ThumbnailImage[];
	} = $props();

	type Omakase = typeof import("@byomakase/omakase-player");

	let container = $state<HTMLElement>();
	let element = $state<HTMLElement>();
	// Omakase finds the element it renders into by id
	const uid = $props.id();
	const elementId = `video-player-${uid}`;
	/** The library once loaded (browser only) and the player rendering into `element` */
	let omakase = $state<Omakase>();
	let player = $state<OmakasePlayer>();
	/** The <video> Omakase made for the loaded source */
	let media = $state<HTMLVideoElement>();
	/** hls.js of an HLS source, for the renditions */
	let hls = $state<Hls>();

	const fps = $derived(timing.frameRate.fpsNumerator / timing.frameRate.fpsDenominator);
	/** The frame of a time in the video, counted from its first frame */
	const frameOf = (time: number) => Math.max(0, Math.floor(time * fps + 1e-3));

	// A seek in flight owns currentTime until it lands; timeupdates from the old position would undo it
	let seeking = false;
	let seekTarget = 0;
	let seekId = 0;

	// Playing before the source has loaded fails and would flip paused back to true
	let ready = $state(false);

	// Until a seek lands, or while playback waits for data, the picture is an old frame
	let seekPending = $state(false);
	// Where the pending seek goes; the seek tile shows this time
	let pendingTime = $state(0);
	let buffering = $state(false);
	let showLoading = $state(false);

	let reloads = $state(0);
	let recentReloads: number[] = [];

	/**
	 * Paused, Omakase seeks by frame: it lands on the frame's start and checks the frame the browser
	 * then presents, nudging until it's the right one. It refuses frame seeks while playing, so those
	 * go by time.
	 */
	async function seekTo(time: number) {
		const p = player;
		const lib = omakase;
		if (!p || !lib || !ready) return;
		const id = ++seekId;
		seeking = true;
		seekPending = true;
		seekTarget = time;
		pendingTime = time;
		try {
			await completion(
				media && !media.paused
					? p.player.seekTo(time)
					: p.player.seekTo(frameOf(time), lib.MediaTemporalFormat.FRAME_COUNT),
			);
		} catch (error) {
			console.warn("Seek failed", error);
		}
		if (id === seekId) seeking = seekPending = false;
	}

	function updateQualities() {
		// named by the short side, so a portrait 1080x1920 rendition is 1080p too
		const heights: number[] = [];
		for (const level of hls?.levels ?? []) {
			const height = renditionQuality({ width: level.width, height: level.height });
			if (height && !heights.includes(height)) heights.push(height);
		}
		qualities = heights.sort((a, b) => b - a);
	}

	function onError() {
		// Expired signed URLs surface as network errors; loading the playlist again signs them anew.
		// An original that can't play won't get better by reloading it.
		if (source.type !== HLS) return;
		const now = Date.now();
		recentReloads = recentReloads.filter((time) => now - time < 60_000);
		if (recentReloads.length >= 3) return;
		recentReloads.push(now);
		reloads++;
	}

	// One player per component; Omakase is browser only, so it's imported here rather than on top
	$effect(() => {
		const host = element;
		if (!host) return;
		let disposed = false;
		let instance: OmakasePlayer | undefined;
		let events: { unsubscribe(): void } | undefined;
		void import("@byomakase/omakase-player").then((lib) => {
			if (disposed) return;
			instance = new lib.OmakasePlayer({
				playerHtmlElementId: elementId,
				// our own controls, timeline and overlays stay; Omakase only plays
				chromingTheme: lib.ChromingTheme.CHROMELESS,
				// the player sits in a shadow root: our overrides go in through Omakase's own stylesheet hook
				chromingStyleUrl: `data:text/css,${encodeURIComponent(omakaseChromeCss)}`,
				playerControllerConfig: {
					[lib.MainMediaType.HLS]: { hlsConfig: { capLevelToPlayerSize: true } },
				},
			});
			events = instance.player.onEvent$.subscribe((event) => {
				const { PlayerEventType: E } = lib;
				switch (event.type) {
					// on every presented frame while playing (requestVideoFrameCallback)
					case E.PLAYER_PLAYBACK_PROGRESS:
					case E.PLAYER_SEEKED:
						if (!seeking) currentTime = event.data.currentTime;
						break;
					case E.PLAYER_PLAY:
						paused = false;
						break;
					case E.PLAYER_PAUSE:
						paused = true;
						// Omakase moves to the start of the frame on screen once paused, with a seek of its own.
						// That seek cuts off one of ours still in flight (a click on the timeline while playing
						// seeks and pauses at once): ours then never completes, and the seek tile would stay
						// over a video that plays on after the click. Seeking again, by frame now, lands it.
						if (seeking) void seekTo(seekTarget);
						else currentTime = instance!.player.getCurrentTime();
						break;
					case E.PLAYER_MAIN_MEDIA_LOAD_ERROR:
						onError();
						break;
				}
			});
			omakase = lib;
			player = instance;
		});
		return () => {
			disposed = true;
			events?.unsubscribe();
			instance?.destroy();
			player = undefined;
			media = undefined;
			hls = undefined;
			ready = false;
			seekPending = buffering = false;
		};
	});

	// Shown only when loading takes a moment, so seeks within the buffer don't flicker
	$effect(() => {
		if (!ready || !(seekPending || buffering)) {
			showLoading = false;
			return;
		}
		const timer = setTimeout(() => (showLoading = true), 150);
		return () => clearTimeout(timer);
	});

	// Only a different URL or type reloads; the page hands in a new but equal object on every poll
	const sourceKey = $derived(`${source.type} ${source.src}`);

	$effect(() => {
		const p = player;
		const lib = omakase;
		if (!p || !lib) return;
		void sourceKey;
		const attempt = reloads;
		const { src, type } = untrack(() => source);
		const resumeAt = untrack(() => currentTime);
		const { fpsNumerator, fpsDenominator } = untrack(() => timing.frameRate);
		// a changed URL makes hls.js fetch the playlists again, with freshly signed URLs
		const url =
			type === HLS && attempt ? `${src}${src.includes("?") ? "&" : "?"}reload=${attempt}` : src;
		ready = false;
		let detach: (() => void) | undefined;
		const loading = p.player
			.loadMainMedia(url, {
				mainMediaType: type === HLS ? lib.MainMediaType.HLS : lib.MainMediaType.MP4,
				// frame seeks and the frame Omakase reports are counted in the export's frame rate
				frameRate: `${fpsNumerator}/${fpsDenominator}`,
			})
			.subscribe({
				next: () => {
					const video = p.player.htmlMediaElement as HTMLVideoElement | undefined;
					if (!video) return;
					hls = p.player.getPlaybackEngine(lib.MainMediaType.HLS)?.hls;
					detach = watchVideo(video);
					media = video;
					ready = true;
					void seekTo(resumeAt);
				},
				error: onError,
			});
		return () => {
			loading.unsubscribe();
			detach?.();
			media = undefined;
			hls = undefined;
		};
	});

	/** Follows what the <video> does on its own; returns the cleanup */
	function watchVideo(video: HTMLVideoElement) {
		// Renditions can differ in size (resize), the aspect ratio stays
		const updateSize = () => {
			if (video.videoWidth > 0 && video.videoHeight > 0) {
				videoSize = { width: video.videoWidth, height: video.videoHeight };
			}
		};
		const onRateChange = () => (playbackRate = video.playbackRate);
		const onWaiting = () => (buffering = true);
		const onFlowing = () => (buffering = false);
		const flowing = ["playing", "canplay", "seeked", "emptied"];
		// iPhone: inline rather than in the system player
		video.playsInline = true;
		updateSize();
		updateQualities();
		const engine = hls;
		const { Events } = (engine?.constructor ?? {}) as Partial<typeof Hls>;
		// a segment URL that expired mid-playback: fatal to hls.js, loading again signs it anew
		const onHlsError = (_: unknown, data: { fatal: boolean }) => {
			if (data.fatal) onError();
		};
		if (engine && Events) {
			engine.on(Events.LEVELS_UPDATED, updateQualities);
			engine.on(Events.ERROR, onHlsError);
		}
		video.addEventListener("resize", updateSize);
		video.addEventListener("loadedmetadata", updateSize);
		video.addEventListener("ratechange", onRateChange);
		video.addEventListener("error", onError);
		video.addEventListener("waiting", onWaiting);
		for (const type of flowing) video.addEventListener(type, onFlowing);
		return () => {
			if (engine && Events) {
				engine.off(Events.LEVELS_UPDATED, updateQualities);
				engine.off(Events.ERROR, onHlsError);
			}
			video.removeEventListener("resize", updateSize);
			video.removeEventListener("loadedmetadata", updateSize);
			video.removeEventListener("ratechange", onRateChange);
			video.removeEventListener("error", onError);
			video.removeEventListener("waiting", onWaiting);
			for (const type of flowing) video.removeEventListener(type, onFlowing);
		};
	}

	$effect(() => {
		const time = currentTime;
		const p = player;
		if (!p || !ready) return;
		const shown = seeking ? seekTarget : p.player.getCurrentTime();
		// Paused, the frame counts; while playing, a time within half a frame is where it already is
		const moved = untrack(() => paused)
			? frameOf(shown) !== frameOf(time)
			: Math.abs(shown - time) > 0.5 / fps;
		if (moved) void seekTo(time);
	});

	$effect(() => {
		const p = player;
		const video = media;
		if (!p || !video || !ready) return;
		if (paused && !video.paused) {
			void completion(p.player.pause()).catch(() => undefined);
		} else if (!paused && video.paused) {
			completion(p.player.play()).catch(() => (paused = true));
		}
	});

	// Pausing on purpose resets the speed; temporary pauses such as scrubbing keep it
	function togglePlayback() {
		paused = !paused;
		if (paused) playbackRate = 1;
	}

	export function toggleMute() {
		muted = !muted;
	}

	// The container goes fullscreen rather than the video, so the control bar comes along
	export function toggleFullscreen() {
		if (document.fullscreenElement) void document.exitFullscreen();
		else void container?.requestFullscreen();
	}

	// iPhone: Safari has fullscreen only for <video> itself, played by the system player
	export function enterNativeFullscreen() {
		type IosVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void };
		(media as IosVideo | undefined)?.webkitEnterFullscreen?.();
	}

	let controlsAwake = $state(false);
	let controlsTimer: ReturnType<typeof setTimeout> | undefined;
	const fullscreenView = $derived(fullscreen || cssFullscreen);
	// A mouse resting on the controls keeps them, e.g. while looking at a seek preview on the bar
	let controlsHovered = $state(false);
	const showControls = $derived(fullscreenView && (controlsAwake || paused || controlsHovered));

	function wakeControls() {
		if (!fullscreenView) return;
		controlsAwake = true;
		clearTimeout(controlsTimer);
		controlsTimer = setTimeout(() => (controlsAwake = false), 2500);
	}

	$effect(() => {
		const el = container;
		if (!el) return;
		const sync = () => {
			fullscreen = document.fullscreenElement === el;
			if (fullscreen) wakeControls();
		};
		el.addEventListener("fullscreenchange", sync);
		return () => {
			el.removeEventListener("fullscreenchange", sync);
			fullscreen = false;
		};
	});

	$effect(() => () => clearTimeout(controlsTimer));
	$effect(() => {
		if (fullscreenView) wakeControls();
		else controlsHovered = false;
	});

	function onVideoClick() {
		togglePlayback();
		flashIndicator(paused ? "pause" : "play");
	}

	$effect(() => {
		if (player && media && media.playbackRate !== playbackRate) {
			void completion(player.player.setPlaybackRate(playbackRate)).catch(() => undefined);
		}
	});

	// Omakase plays the sound through Web Audio, so volume and mute go through it, not the <video>
	$effect(() => {
		const audio = media && player?.player.audio;
		if (audio && audio.muted !== muted)
			void completion(audio.setMuted(muted)).catch(() => undefined);
	});

	$effect(() => {
		const audio = media && player?.player.audio;
		if (audio && audio.volume !== volume) {
			void completion(audio.setVolume(volume)).catch(() => undefined);
		}
	});

	// The poster goes onto the video only once it has loaded: the video would draw it line by line
	// over the placeholder while it loads
	let posterLoaded = $state(false);
	$effect(() => {
		posterLoaded = false;
		if (!poster) return;
		// the browser caches it, so the video element doesn't load it a second time
		const image = new Image();
		image.onload = () => (posterLoaded = true);
		image.src = poster;
		return () => (image.onload = null);
	});

	$effect(() => {
		if (media) media.poster = poster && posterLoaded ? poster : "";
	});
	/** Once the video played or seeked, it shows its own frame instead of the poster */
	let showsFrame = $state(false);
	$effect(() => {
		if (!paused || currentTime > 0) showsFrame = true;
	});
	const placeholder = $derived.by(() => {
		if (!posterBlurhash || posterLoaded || showsFrame) return null;
		const ratio = videoSize ? videoSize.width / videoSize.height : aspectRatio;
		if (!ratio || !Number.isFinite(ratio)) return null;
		// in the picture's aspect ratio, so background-size: contain letterboxes it like the video
		const width = 16;
		return blurhashDataUrl(posterBlurhash, width, Math.max(1, Math.round(width / ratio)));
	});

	// A seek the network keeps waiting shows the sprite tile of its target instead of the old frame,
	// until the video has the real one. Only after the loading delay, so seeks within the buffer
	// don't flash a tile, and the tile is a soft stand-in (one keyframe per segment, 160px wide)
	// that must never be taken for the frame itself.
	const seekTile = $derived(seekPending ? seekTileAt(seekThumbnails, pendingTime) : undefined);
	// Sheets load when a seek first needs them; the scrub bar's hover previews have usually fetched them already
	const sheets = new SvelteMap<string, HTMLImageElement>();
	// Bookkeeping only: the loaded sheets above are what the picture reacts to
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const requestedSheets = new Set<string>();
	$effect(() => {
		const url = seekTile?.url;
		if (!url || requestedSheets.has(url)) return;
		requestedSheets.add(url);
		const image = new Image();
		image.onload = () => sheets.set(url, image);
		image.onerror = () => requestedSheets.delete(url);
		image.src = url;
	});
	const shownSeekTile = $derived(
		showLoading && seekTile && sheets.has(seekTile.url) ? seekTile : undefined,
	);
	let seekCanvas = $state<HTMLCanvasElement>();
	$effect(() => {
		const canvas = seekCanvas;
		const tile = shownSeekTile;
		const sheet = tile && sheets.get(tile.url);
		if (!canvas || !tile || !sheet) return;
		const ratio = videoSize ? videoSize.width / videoSize.height : aspectRatio;
		const rect = tilePictureRect(tile, ratio);
		canvas.width = Math.max(1, Math.round(rect.width));
		canvas.height = Math.max(1, Math.round(rect.height));
		canvas
			.getContext("2d")
			?.drawImage(
				sheet,
				(tile.coords?.x ?? 0) + rect.x,
				(tile.coords?.y ?? 0) + rect.y,
				rect.width,
				rect.height,
				0,
				0,
				canvas.width,
				canvas.height,
			);
	});

	$effect(() => {
		const engine = hls;
		const selected = quality;
		void qualities; // the renditions only appear once the playlist has loaded
		if (!engine?.levels.length) return;
		const index =
			selected === "auto" // -1 lets hls.js choose
				? -1
				: engine.levels.findIndex((level) => renditionQuality(level) === selected);
		if (engine.currentLevel !== index) engine.currentLevel = index;
	});

	let indicator = $state<{ id: number; kind: "play" | "pause" }>();
	let indicatorId = 0;
	let indicatorTimer: ReturnType<typeof setTimeout> | undefined;

	function flashIndicator(kind: "play" | "pause") {
		clearTimeout(indicatorTimer);
		indicator = { id: ++indicatorId, kind };
		indicatorTimer = setTimeout(() => (indicator = undefined), 1000);
	}

	$effect(() => () => clearTimeout(indicatorTimer));
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	bind:this={container}
	class="group relative flex h-full w-full flex-col"
	class:bg-black={fullscreenView}
	class:cursor-none={fullscreenView && !showControls}
	class:css-fullscreen={cssFullscreen && !fullscreen}
	onpointermove={wakeControls}
	onfocusin={wakeControls}
>
	<!-- A size container: the screen box below fits itself into it with cqw/cqh -->
	<div class="relative min-h-0 flex-1" style:container-type={screenAspect ? "size" : undefined}>
		<div
			class="absolute inset-0"
			class:screen={!!screenAspect}
			style:--screen-aspect={screenAspect}
		>
			{#if placeholder}
				<div
					class="pointer-events-none absolute inset-0 bg-contain bg-center bg-no-repeat"
					style:background-image="url({placeholder})"
					aria-hidden="true"
				></div>
			{/if}
			<!-- svelte-ignore a11y_click_events_have_key_events -->
			<div
				bind:this={element}
				id={elementId}
				class="omakase-host absolute inset-0"
				onclick={onVideoClick}
			></div>
			{#if shownSeekTile}
				<!-- Scaled like the video (object-fit: contain), so it covers the old frame exactly -->
				<canvas
					bind:this={seekCanvas}
					class="pointer-events-none absolute inset-0 h-full w-full object-contain blur-xs"
					aria-hidden="true"
				></canvas>
			{/if}
			{#if overlay}{@render overlay()}{/if}
		</div>

		{#if !ready}
			<div
				class="pointer-events-none absolute inset-0 flex items-center justify-center bg-base-100/50"
				role="status"
				aria-live="polite"
			>
				<LoadingAnimation class="size-24" />
			</div>
		{/if}

		{#if showLoading}
			<!-- Over a seek tile only a small spinner in the corner: the tile is what scrubbing is about -->
			<div
				class="pointer-events-none absolute inset-0 flex {shownSeekTile
					? 'items-end justify-end p-3'
					: 'items-center justify-center bg-base-100/50'}"
				role="status"
				aria-live="polite"
				aria-label="Loading frame"
				transition:fade={{ duration: 100 }}
			>
				<LoadingAnimation class={shownSeekTile ? "size-8" : "size-16"} />
			</div>
		{/if}

		{#if indicator}
			{#key indicator.id}
				<div class="pointer-events-none absolute inset-0 flex items-center justify-center">
					<div class="indicator rounded-full bg-black/60 p-5 text-white">
						{#if indicator.kind === "play"}
							<Play size={32} class="fill-current" />
						{:else}
							<Pause size={32} class="fill-current" />
						{/if}
					</div>
				</div>
			{/key}
		{/if}
	</div>

	{#if fullscreenView && fullscreenControls}
		<div
			class="absolute inset-x-0 bottom-0 bg-base-100/90 backdrop-blur transition-opacity duration-200"
			class:opacity-0={!showControls}
			class:pointer-events-none={!showControls}
			onpointerenter={(event) => (controlsHovered = event.pointerType === "mouse")}
			onpointerleave={() => (controlsHovered = false)}
		>
			{@render fullscreenControls()}
		</div>
	{/if}
</div>

<style>
	/* The largest box of the screen's shape, centred */
	.screen {
		margin: auto;
		width: min(100cqw, 100cqh * var(--screen-aspect));
		height: min(100cqh, 100cqw / var(--screen-aspect));
		background: black;
	}
	.css-fullscreen {
		position: fixed;
		inset: 0;
		z-index: 50;
		width: 100vw;
		height: 100dvh;
	}

	/* Omakase's elements fill the box, the picture letterboxed in it */
	.omakase-host :global(*:not(video)) {
		width: 100%;
		height: 100%;
	}
	.omakase-host :global(video) {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	.indicator {
		animation: indicator-flash 800ms ease-out forwards;
	}

	@keyframes indicator-flash {
		from {
			opacity: 0.9;
			transform: scale(0.8);
		}
		to {
			opacity: 0;
			transform: scale(1.2);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.indicator {
			animation-name: indicator-fade;
		}
		@keyframes indicator-fade {
			from {
				opacity: 0.9;
			}
			to {
				opacity: 0;
			}
		}
	}
</style>
