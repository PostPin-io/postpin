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
	import { fade } from "svelte/transition";
	import LoadingAnimation from "#lib/components/layout/LoadingAnimation.svelte";
	import { isBuffered, once } from "./video-seek.ts";
	import { renditionQuality } from "@postpin-io/shared/media/hls";
	import { blurhashDataUrl } from "#lib/components/media/blurhash.ts";
	import type { HlsJsVideoElement } from "@videojs/html/media/hlsjs-video";
	import type { FrameTiming } from "@postpin-io/shared/logic/timecode";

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
	} = $props();

	let container = $state<HTMLElement>();
	let element = $state<HTMLElement>();
	/** The element once <hlsjs-video> is defined and set up */
	let media = $state<HlsJsVideoElement>();

	const fps = $derived(timing.frameRate.fpsNumerator / timing.frameRate.fpsDenominator);

	// A seek in flight owns currentTime until it lands; timeupdates from the old position would undo it
	let seeking = false;
	let seekTarget = 0;
	let seekId = 0;

	// Playing before the source has loaded fails and would flip paused back to true
	let ready = $state(false);

	// Until a seek lands, or while playback waits for data, the picture is an old frame
	let seekPending = $state(false);
	let buffering = $state(false);
	let showLoading = $state(false);

	let reloads = $state(0);
	let recentReloads: number[] = [];

	async function seekTo(time: number) {
		const el = media;
		if (!el) return;
		const id = ++seekId;
		seeking = true;
		seekPending = true;
		seekTarget = time;
		// hls.js loads the next segment for a cold seek to the last frames before a segment boundary, so the wrong
		// frame shows. Seeking a little earlier first loads the right segment.
		if (time > 0.1 && !isBuffered(el.buffered, time)) {
			const preSeeked = once(el, "seeked");
			el.currentTime = time - 0.1;
			await preSeeked;
			if (id !== seekId) return;
		}
		const seeked = once(el, "seeked");
		el.currentTime = time;
		await seeked;
		if (id === seekId) seeking = seekPending = false;
	}

	function updateQualities() {
		const renditions = media?.videoRenditions;
		// named by the short side, so a portrait 1080x1920 rendition is 1080p too
		const heights: number[] = [];
		for (let i = 0; i < (renditions?.length ?? 0); i++) {
			const height = renditionQuality({
				width: renditions![i]!.width ?? 0,
				height: renditions![i]!.height ?? 0,
			});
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

	$effect(() => {
		const host = element;
		if (!host) return;
		let el: HlsJsVideoElement | undefined;
		let frame = 0;
		let disposed = false;
		// Registers <hlsjs-video>; importing it only in the browser keeps it out of SSR
		void import("@videojs/html/media/hlsjs-video").then(async () => {
			await customElements.whenDefined("hlsjs-video");
			if (disposed) return;
			// Listeners go on after the upgrade: the element only forwards media events it was asked for as itself
			const video = host as HlsJsVideoElement;
			const syncTime = () => {
				if (!seeking) currentTime = video.currentTime;
			};
			// timeupdate fires only a few times a second; follow every frame while playing so the playhead moves smoothly
			const followPlayback = () => {
				syncTime();
				if (!video.paused) frame = requestAnimationFrame(followPlayback);
			};
			video.addEventListener("timeupdate", syncTime);
			video.addEventListener("play", () => {
				paused = false;
				cancelAnimationFrame(frame);
				frame = requestAnimationFrame(followPlayback);
			});
			video.addEventListener("pause", () => {
				paused = true;
				syncTime();
			});
			video.addEventListener("ratechange", () => (playbackRate = video.playbackRate));
			video.addEventListener("volumechange", () => {
				muted = video.muted;
				volume = video.volume;
			});
			// Renditions can differ in size (resize), the aspect ratio stays
			const updateSize = () => {
				if (video.videoWidth > 0 && video.videoHeight > 0) {
					videoSize = { width: video.videoWidth, height: video.videoHeight };
				}
			};
			video.addEventListener("resize", updateSize);
			video.addEventListener("loadedmetadata", () => {
				updateSize();
				ready = true;
				updateQualities();
				video.videoRenditions?.addEventListener("addrendition", updateQualities);
			});
			video.addEventListener("error", onError);
			video.addEventListener("waiting", () => (buffering = true));
			for (const type of ["playing", "canplay", "seeked", "emptied"]) {
				video.addEventListener(type, () => (buffering = false));
			}
			el = video;
			media = video;
		});
		return () => {
			disposed = true;
			cancelAnimationFrame(frame);
			el?.pause();
			media = undefined;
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
		const el = media;
		if (!el) return;
		void sourceKey;
		const attempt = reloads;
		const { src, type } = untrack(() => source);
		const resumeAt = untrack(() => currentTime);
		el.addEventListener("loadedmetadata", () => void seekTo(resumeAt), { once: true });
		if (type === HLS) {
			// a changed URL makes the element fetch the playlists again, with freshly signed URLs
			const url = attempt ? `${src}${src.includes("?") ? "&" : "?"}reload=${attempt}` : src;
			el.source = {
				src: url,
				type,
				preferPlayback: "mse",
				engine: { hlsJs: { capLevelToPlayerSize: true } },
			};
		} else {
			el.source = { src, type };
		}
	});

	$effect(() => {
		const time = currentTime;
		const el = media;
		if (!el) return;
		const shown = seeking ? seekTarget : el.currentTime;
		if (Math.abs(shown - time) > 0.5 / fps) void seekTo(time);
	});

	$effect(() => {
		const el = media;
		if (!el || !ready) return;
		if (paused && !el.paused) el.pause();
		else if (!paused && el.paused) el.play().catch(() => (paused = true));
	});

	// Pausing on purpose resets the speed; temporary pauses such as scrubbing keep it
	function togglePlayback() {
		paused = !paused;
		if (paused) playbackRate = 1;
	}

	export function toggleMute() {
		if (media) media.muted = !media.muted;
	}

	// The container goes fullscreen rather than the video, so the control bar comes along
	export function toggleFullscreen() {
		if (document.fullscreenElement) void document.exitFullscreen();
		else void container?.requestFullscreen();
	}

	// iPhone: Safari has fullscreen only for <video> itself, played by the system player.
	// <hlsjs-video> keeps its <video> in its shadow root.
	export function enterNativeFullscreen() {
		type IosVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void };
		const video = (element?.shadowRoot ?? element)?.querySelector<IosVideo>("video");
		video?.webkitEnterFullscreen?.();
	}

	let controlsAwake = $state(false);
	let controlsTimer: ReturnType<typeof setTimeout> | undefined;
	const fullscreenView = $derived(fullscreen || cssFullscreen);
	const showControls = $derived(fullscreenView && (controlsAwake || paused));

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
	});

	function onVideoClick() {
		togglePlayback();
		flashIndicator(paused ? "pause" : "play");
	}

	$effect(() => {
		if (media && media.playbackRate !== playbackRate) media.playbackRate = playbackRate;
	});

	$effect(() => {
		if (media && media.muted !== muted) media.muted = muted;
	});

	$effect(() => {
		if (media && media.volume !== volume) media.volume = volume;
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

	$effect(() => {
		const renditions = media?.videoRenditions;
		const selected = quality;
		void qualities; // the renditions only appear once the playlist has loaded
		if (!renditions?.length) return;
		let index = -1; // -1 lets hls.js choose
		if (selected !== "auto") {
			for (let i = 0; i < renditions.length; i++) {
				const rendition = renditions[i]!;
				const height = renditionQuality({
					width: rendition.width ?? 0,
					height: rendition.height ?? 0,
				});
				if (height === selected) index = i;
			}
		}
		if (renditions.selectedIndex !== index) renditions.selectedIndex = index;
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
			<hlsjs-video
				bind:this={element}
				playsinline
				class="absolute inset-0 block"
				onclick={onVideoClick}
			></hlsjs-video>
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
			<div
				class="pointer-events-none absolute inset-0 flex items-center justify-center bg-base-100/50"
				role="status"
				aria-live="polite"
				aria-label="Loading frame"
				transition:fade={{ duration: 100 }}
			>
				<LoadingAnimation class="size-16" />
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
