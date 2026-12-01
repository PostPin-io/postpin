<script lang="ts">
	// docs/guides/tutorials/install-desktop.md: keep both in step. Steps, sign-in and ending come
	// from InstallTutorial; this is what is special about PostPin Desktop. It works with several
	// programs, each gets its variant here (the program switch), not a new tutorial.
	import { untrack } from "svelte";
	import { version } from "$app/env";
	import type { GuideStatus } from "@postpin-io/shared/db/enums";
	import { DOWNLOADS_URL, desktopLinuxPackages, type DesktopOs } from "#lib/downloads.ts";
	import { PLUGIN_PROGRAMS } from "#lib/plugin-programs.ts";
	import { guideState } from "../guide-state.svelte.ts";
	import type { GuideProgressEntry } from "../guides.remote.ts";
	import InstallTutorial from "./InstallTutorial.svelte";

	interface Props {
		progress: GuideProgressEntry | undefined;
		save: (status: GuideStatus, step?: string, context?: Record<string, string>) => Promise<void>;
	}
	let { progress, save }: Props = $props();

	// Every program of PostPin Desktop. A new one also needs its texts below, otherwise it gets
	// Pro Tools'
	const PROGRAMS = PLUGIN_PROGRAMS.flatMap(({ name, install }) =>
		install.guide === "install-desktop" ? [{ value: install.program, label: name }] : [],
	);
	const isProgram = (value: string | undefined): value is string =>
		PROGRAMS.some((p) => p.value === value);

	// The answer to the plugin question first, then where the tutorial left off
	const initial = untrack(() =>
		[guideState.requestedWith?.program, progress?.context?.program].find(isProgram),
	);
	let program = $state<string>(initial ?? "pro-tools");
	// Not every program runs everywhere: Pro Tools has no Linux version, Baselight no Windows one
	const oses = $derived<readonly DesktopOs[]>(
		PLUGIN_PROGRAMS.find(
			({ install }) => install.guide === "install-desktop" && install.program === program,
		)?.os ?? ["mac", "windows"],
	);
	const linuxPackages = desktopLinuxPackages(version);

	// The ArtCraft apps work the same way: PostPin Desktop starts them with remote control
	const CRAFT_APPS: Record<string, { name: string; uploads: string; back: string; open: string }> =
		{
			filmcraft: {
				name: "FilmCraft",
				uploads: "exports of your sequence",
				back: "onto it",
				open: "your project and a sequence",
			},
			effectcraft: {
				name: "EffectCraft",
				uploads: "renders of your composition",
				back: "onto it",
				open: "your project and a composition",
			},
			soundcraft: {
				name: "SoundCraft",
				uploads: "your session's picture with the mix",
				back: "as markers in the session",
				open: "your session",
			},
		};
	const craft = $derived(CRAFT_APPS[program]);
	// PostPin Desktop sets REAPER up itself, once, while REAPER is closed
	const reaper = $derived(program === "reaper");
	// Baselight loads PostPin's script when it starts, so it starts after PostPin Desktop set it up
	const baselight = $derived(program === "baselight");
</script>

{#snippet download(os: DesktopOs)}
	<h2 class="text-2xl font-bold">Get PostPin Desktop</h2>
	{#if craft}
		<p class="text-base-content/70">
			PostPin Desktop connects PostPin to {craft.name}: it uploads {craft.uploads} and brings your reviewers'
			markers back {craft.back}.
		</p>
		<div class="alert text-sm alert-info" role="note">
			It needs <strong>{craft.name}</strong> installed in its usual place on this computer.
		</div>
	{:else if reaper}
		<p class="text-base-content/70">
			PostPin Desktop connects PostPin to REAPER: it uploads renders of your project and brings your
			reviewers' markers back as markers and regions.
		</p>
		<div class="alert text-sm alert-info" role="note">
			It needs <strong>REAPER</strong> on this computer, started at least once.
		</div>
	{:else if baselight}
		<p class="text-base-content/70">
			PostPin Desktop connects PostPin to Baselight: it uploads renders of your scene and brings
			your reviewers' markers back as marks on its timeline.
		</p>
		<div class="alert text-sm alert-info" role="note">
			It needs <strong>Baselight</strong> on this {os === "mac" ? "Mac" : "computer"}: install
			PostPin Desktop on the one that runs Baselight.
		</div>
	{:else}
		<p class="text-base-content/70">
			PostPin Desktop connects PostPin to Pro Tools: it uploads bounces of your session and brings
			your reviewers' markers back as memory locations.
		</p>
		<div class="alert text-sm alert-info" role="note">
			It needs <strong>Pro Tools 2025.10 or newer</strong>.
		</div>
	{/if}
{/snippet}

<!-- Windows only: the macOS app is signed and notarized -->
{#snippet security(file: string)}
	<h2 class="text-2xl font-bold">Open the installer</h2>
	<p class="text-base-content/70">
		Open <code class="text-sm break-all">{file}</code> from your Downloads. Our Windows installer
		isn't signed yet, so Windows stops it first with <strong>“Windows protected your PC”</strong>.
	</p>
	<ol class="list-decimal space-y-2 pl-6">
		<li>Click <strong>More info</strong>.</li>
		<li>
			Check that the app is <code class="text-sm break-all">{file}</code>, then click
			<strong>Run anyway</strong>.
		</li>
	</ol>
{/snippet}

{#snippet install(file: string, os: DesktopOs)}
	<h2 class="text-2xl font-bold">Install PostPin Desktop</h2>
	{#if os === "mac"}
		<ol class="list-decimal space-y-2 pl-6">
			<li>Open <code class="text-sm break-all">{file}</code> from your Downloads.</li>
			<li>Drag <strong>PostPin Desktop</strong> into the <strong>Applications</strong> folder.</li>
			<li>
				Open it from Applications. macOS asks once whether to open an app from the internet: click
				<strong>Open</strong>.
			</li>
		</ol>
	{:else if os === "linux"}
		<ol class="list-decimal space-y-2 pl-6">
			<li>
				Make <code class="text-sm break-all">{file}</code> executable: in its properties, or with
				<code class="text-sm break-all">chmod +x {file}</code>.
			</li>
			<li>Open it. It runs as it is, without installing.</li>
		</ol>
		<p class="text-sm text-base-content/70">
			Rather have a package? There is a
			<a class="link" href={linuxPackages?.deb ?? DOWNLOADS_URL}>.deb</a> for Debian and Ubuntu and
			an
			<a class="link" href={linuxPackages?.rpm ?? DOWNLOADS_URL}>.rpm</a> for Fedora and Rocky Linux.
			Install it with your package manager, then start PostPin Desktop from your apps.
		</p>
	{:else}
		<p class="text-base-content/70">
			The installer runs by itself, without further questions, and starts PostPin Desktop when it's
			done.
		</p>
	{/if}
	<p class="text-sm text-base-content/70">PostPin Desktop updates itself from then on.</p>
{/snippet}

{#snippet open()}
	{#if craft}
		<h2 class="text-2xl font-bold">Quit {craft.name}</h2>
		<p class="text-base-content/70">
			{craft.name} only lets PostPin in when PostPin Desktop starts it. You pick {craft.name} in PostPin
			Desktop once you're signed in, and it opens {craft.name} for you.
		</p>
		<ol class="list-decimal space-y-2 pl-6">
			<li>Quit <strong>{craft.name}</strong> if it's open.</li>
			<li>Keep <strong>PostPin Desktop</strong> open.</li>
		</ol>
	{:else if reaper}
		<h2 class="text-2xl font-bold">Quit REAPER</h2>
		<p class="text-base-content/70">
			PostPin Desktop sets REAPER up by itself the first time: it adds a script and a web interface
			of its own. REAPER has to be closed for that.
		</p>
		<ol class="list-decimal space-y-2 pl-6">
			<li>Quit <strong>REAPER</strong> if it's open.</li>
			<li>Keep <strong>PostPin Desktop</strong> open.</li>
		</ol>
	{:else if baselight}
		<h2 class="text-2xl font-bold">Quit Baselight</h2>
		<p class="text-base-content/70">
			PostPin Desktop sets Baselight up by itself the first time: it adds a script to Baselight's
			scripts folder, which Baselight loads when it starts.
		</p>
		<ol class="list-decimal space-y-2 pl-6">
			<li>Quit <strong>Baselight</strong> if it's open.</li>
			<li>Keep <strong>PostPin Desktop</strong> open.</li>
		</ol>
	{:else}
		<h2 class="text-2xl font-bold">Open Pro Tools</h2>
		<ol class="list-decimal space-y-2 pl-6">
			<li>Start <strong>Pro Tools</strong> and open a session.</li>
			<li>Keep <strong>PostPin Desktop</strong> open next to it.</li>
		</ol>
		<details class="collapse-arrow collapse bg-base-200">
			<summary class="collapse-title text-sm font-semibold"
				>PostPin Desktop can't reach Pro Tools?</summary
			>
			<div class="collapse-content space-y-2 text-sm text-base-content/70">
				<p>
					“Pro Tools is not running, or its scripting interface is disabled”: make sure Pro Tools is
					running with a session open, then try again.
				</p>
				<p>
					“Pro Tools 2025.10 or newer is required”: update Pro Tools, PostPin uses its scripting
					interface, which older versions don't have in full.
				</p>
			</div>
		</details>
	{/if}
{/snippet}

{#snippet done()}
	<h2 class="text-2xl font-bold">PostPin Desktop is connected</h2>
	{#if craft}
		<p class="text-base-content/70">
			In PostPin Desktop, choose <strong>{craft.name}</strong> under <strong>Program</strong>. It
			opens {craft.name}: open {craft.open}, then upload and pull markers from there.
		</p>
		<details class="collapse-arrow collapse bg-base-200 text-left">
			<summary class="collapse-title text-sm font-semibold"
				>PostPin Desktop can't reach {craft.name}?</summary
			>
			<div class="collapse-content space-y-2 text-sm text-base-content/70">
				<p>
					“{craft.name} is running without remote control”: quit {craft.name}, then PostPin Desktop
					starts it again.
				</p>
				<p>
					“{craft.name} isn't installed”: install {craft.name} in its usual place, then try again.
				</p>
			</div>
		</details>
	{:else if reaper}
		<p class="text-base-content/70">
			In PostPin Desktop, choose <strong>REAPER</strong> under <strong>Program</strong>, which sets
			REAPER up. Then start REAPER and open your project: upload and pull markers from PostPin
			Desktop.
		</p>
		<details class="collapse-arrow collapse bg-base-200 text-left">
			<summary class="collapse-title text-sm font-semibold"
				>PostPin Desktop can't reach REAPER?</summary
			>
			<div class="collapse-content space-y-2 text-sm text-base-content/70">
				<p>
					“PostPin needs to set up REAPER once”: quit REAPER, then start it again once PostPin
					Desktop has set it up.
				</p>
				<p>
					“REAPER isn't set up on this computer yet”: start REAPER once, quit it, then try again.
				</p>
				<p>
					“REAPER doesn't answer”: close any open window in REAPER, like the render window or the
					evaluation reminder, then try again.
				</p>
			</div>
		</details>
	{:else if baselight}
		<p class="text-base-content/70">
			In PostPin Desktop, choose <strong>Baselight</strong> under <strong>Program</strong>, which
			sets Baselight up. Then start Baselight and open a scene: upload and pull markers from PostPin
			Desktop.
		</p>
		<details class="collapse-arrow collapse bg-base-200 text-left">
			<summary class="collapse-title text-sm font-semibold"
				>PostPin Desktop can't reach Baselight?</summary
			>
			<div class="collapse-content space-y-2 text-sm text-base-content/70">
				<p>
					“PostPin has set Baselight up” or “Baselight hasn't loaded PostPin's script”: quit
					Baselight and start it again.
				</p>
				<p>
					“Open a scene in Baselight first”: open the scene you want to work on, then try again.
				</p>
			</div>
		</details>
	{:else}
		<p class="text-base-content/70">
			You can now create projects and timelines from PostPin Desktop, upload bounces of your Pro
			Tools session, and pull your reviewers' markers back onto it.
		</p>
	{/if}
{/snippet}

<InstallTutorial
	guideId="install-desktop"
	plugin="desktop"
	clientId="io.postpin.desktop"
	loginWhere="PostPin Desktop"
	app="PostPin Desktop"
	{oses}
	securityOn={["windows"]}
	programs={PROGRAMS}
	bind:program
	openLabel={craft
		? `Quit ${craft.name}`
		: reaper
			? "Quit REAPER"
			: baselight
				? "Quit Baselight"
				: "Open Pro Tools"}
	connectedFeedback="PostPin Desktop connected"
	{download}
	{security}
	{install}
	{open}
	{done}
	{progress}
	{save}
/>
