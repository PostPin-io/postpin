<script lang="ts">
	import Heart from "@lucide/svelte/icons/heart";
	import MessageCircle from "@lucide/svelte/icons/message-circle";
	import Send from "@lucide/svelte/icons/send";
	import Ellipsis from "@lucide/svelte/icons/ellipsis";
	import Camera from "@lucide/svelte/icons/camera";
	import Music from "@lucide/svelte/icons/music";
	import House from "@lucide/svelte/icons/house";
	import Search from "@lucide/svelte/icons/search";
	import SquarePlus from "@lucide/svelte/icons/square-plus";
	import Clapperboard from "@lucide/svelte/icons/clapperboard";
	import CircleUser from "@lucide/svelte/icons/circle-user";
	import Bookmark from "@lucide/svelte/icons/bookmark";
	import Forward from "@lucide/svelte/icons/forward";
	import Tv from "@lucide/svelte/icons/tv";
	import Users from "@lucide/svelte/icons/users";
	import Plus from "@lucide/svelte/icons/plus";
	import MessageSquare from "@lucide/svelte/icons/message-square";
	import User from "@lucide/svelte/icons/user";
	import { SAFE_AREAS, SCREEN, type SafeZone } from "./safe-zones.ts";

	interface Props {
		zone: Exclude<SafeZone, "off">;
		/**
		 * Only the safe area and what lies outside it: the vertical layout has its own buttons where
		 * the app's would be, the two would only pile up
		 */
		minimal?: boolean;
	}
	let { zone, minimal = false }: Props = $props();

	const safe = $derived(SAFE_AREAS[zone]);
	const { width: W, height: H } = SCREEN;
	// Everything outside the safe area, dimmed a little: an even-odd path with the safe area as its hole
	const outside = $derived(
		`M0 0H${W}V${H}H0Z M${safe.x} ${safe.y}v${safe.height}h${safe.width}v${-safe.height}Z`,
	);
	// Icon size and the centre of the action column on the right
	const ICON = 76;
	const COLUMN_X = 1010;
	const tabX = [108, 324, 540, 756, 972];
</script>

<!--
	A suggestion of the platform's UI on a 1080x1920 screen, in generic shapes: enough to see what a
	caption or the action buttons would cover, without copying either app. The player sizes this
	layer to the 9:16 screen the picture is fitted into.
-->
<svg
	class="pointer-events-none absolute inset-0 h-full w-full text-white select-none"
	viewBox="0 0 {W} {H}"
	preserveAspectRatio="xMidYMid meet"
	aria-hidden="true"
	font-family="system-ui, sans-serif"
	fill="currentColor"
>
	<defs>
		<linearGradient id="safe-zone-top" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="black" stop-opacity="0.45" />
			<stop offset="1" stop-color="black" stop-opacity="0" />
		</linearGradient>
		<linearGradient id="safe-zone-bottom" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="black" stop-opacity="0" />
			<stop offset="1" stop-color="black" stop-opacity="0.55" />
		</linearGradient>
	</defs>

	<!-- The apps shade the picture behind their UI; without it, the outside is dimmed a little more -->
	{#if !minimal}
		<rect width={W} height="320" fill="url(#safe-zone-top)" />
		<rect y="1300" width={W} height={H - 1300} fill="url(#safe-zone-bottom)" />
	{/if}
	<path d={outside} fill="black" fill-opacity={minimal ? 0.3 : 0.18} fill-rule="evenodd" />

	<!-- Shadowed like the apps' own UI, so it reads on bright pictures too -->
	{#if !minimal}<g class="ui">
			{#if zone === "instagram"}
				<!-- Header -->
				<text x="60" y="178" font-size="58" font-weight="700">Reels</text>
				<Camera x={W - 60 - 64} y="122" size={64} />

				<!-- Actions -->
				{#each [{ Icon: Heart, y: 1130, count: "24.1K" }, { Icon: MessageCircle, y: 1290, count: "312" }, { Icon: Send, y: 1450, count: "1.2K" }] as action (action.y)}
					<action.Icon x={COLUMN_X - ICON / 2} y={action.y} size={ICON} />
					<text x={COLUMN_X} y={action.y + ICON + 42} font-size="30" text-anchor="middle"
						>{action.count}</text
					>
				{/each}
				<Ellipsis x={COLUMN_X - ICON / 2} y="1600" size={ICON} />
				<rect
					x={COLUMN_X - 32}
					y="1700"
					width="64"
					height="64"
					rx="14"
					fill="white"
					fill-opacity="0.35"
					stroke="white"
					stroke-width="5"
				/>

				<!-- Account, caption, audio -->
				<circle
					cx="98"
					cy="1592"
					r="38"
					fill="white"
					fill-opacity="0.35"
					stroke="white"
					stroke-width="4"
				/>
				<text x="152" y="1604" font-size="36" font-weight="700">username</text>
				<rect
					x="330"
					y="1560"
					width="140"
					height="60"
					rx="16"
					fill="none"
					stroke="white"
					stroke-width="4"
				/>
				<text x="400" y="1600" font-size="28" font-weight="600" text-anchor="middle">Follow</text>
				<rect x="60" y="1652" width="640" height="28" rx="14" fill-opacity="0.8" />
				<Music x="60" y="1704" size={38} />
				<rect x="112" y="1712" width="360" height="24" rx="12" fill-opacity="0.65" />

				<!-- Tab bar -->
				<rect y="1792" width={W} height={H - 1792} fill="black" fill-opacity="0.7" />
				{#each [House, Search, SquarePlus, Clapperboard, CircleUser] as Icon, i (i)}
					<Icon x={tabX[i]! - 32} y="1824" size={64} />
				{/each}
			{:else}
				<!-- Header: feeds in the middle, live and search at the sides -->
				<Tv x="52" y="122" size={64} />
				<text
					x="440"
					y="176"
					font-size="42"
					font-weight="600"
					text-anchor="middle"
					fill-opacity="0.7">Following</text
				>
				<text x="664" y="176" font-size="44" font-weight="700" text-anchor="middle">For You</text>
				<rect x="624" y="198" width="80" height="7" rx="3.5" />
				<Search x={W - 52 - 64} y="122" size={64} />

				<!-- Actions: the account on top, the sound at the bottom -->
				<circle
					cx={COLUMN_X}
					cy="1000"
					r="50"
					fill="white"
					fill-opacity="0.35"
					stroke="white"
					stroke-width="5"
				/>
				<circle cx={COLUMN_X} cy="1052" r="20" fill="#fe2c55" />
				<Plus x={COLUMN_X - 15} y="1037" size={30} strokeWidth={4} />
				{#each [{ Icon: Heart, y: 1110, count: "24.1K" }, { Icon: MessageSquare, y: 1260, count: "312" }, { Icon: Bookmark, y: 1410, count: "1.5K" }, { Icon: Forward, y: 1560, count: "980" }] as action (action.y)}
					<action.Icon x={COLUMN_X - ICON / 2} y={action.y} size={ICON} />
					<text x={COLUMN_X} y={action.y + ICON + 40} font-size="30" text-anchor="middle"
						>{action.count}</text
					>
				{/each}
				<circle
					cx={COLUMN_X}
					cy="1742"
					r="40"
					fill="white"
					fill-opacity="0.35"
					stroke="white"
					stroke-width="12"
					stroke-opacity="0.6"
				/>

				<!-- Account, caption, sound -->
				<text x="60" y="1588" font-size="40" font-weight="700">@username</text>
				<rect x="60" y="1620" width="640" height="26" rx="13" fill-opacity="0.8" />
				<rect x="60" y="1662" width="480" height="26" rx="13" fill-opacity="0.8" />
				<Music x="60" y="1706" size={36} />
				<rect x="110" y="1713" width="380" height="22" rx="11" fill-opacity="0.65" />

				<!-- Tab bar with the create button in the middle -->
				<rect y="1792" width={W} height={H - 1792} fill="black" fill-opacity="0.85" />
				{#each [House, Users, null, MessageSquare, User] as Icon, i (i)}
					{#if Icon}
						<Icon x={tabX[i]! - 32} y="1824" size={64} />
					{:else}
						<rect x={tabX[i]! - 62} y="1818" width="124" height="76" rx="20" />
						<Plus x={tabX[i]! - 26} y="1830" size={52} color="black" strokeWidth={3} />
					{/if}
				{/each}
			{/if}
		</g>{/if}

	<!-- The safe area itself -->
	<rect
		x={safe.x}
		y={safe.y}
		width={safe.width}
		height={safe.height}
		fill="none"
		stroke="#facc15"
		stroke-width="4"
		stroke-dasharray="18 12"
	/>
	<text x={safe.x + 16} y={safe.y + 46} font-size="34" font-weight="600" fill="#facc15"
		>Safe zone</text
	>
</svg>

<style>
	.ui {
		filter: drop-shadow(0 2px 3px rgb(0 0 0 / 0.5));
	}
</style>
