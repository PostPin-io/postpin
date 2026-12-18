<script lang="ts">
	import type { Snippet } from "svelte";
	import type { FileSource, HostBridge, NleBridge } from "../bridge";
	import { setBridges, setBuild, type PluginBuild } from "./context";
	import Login from "./Login.svelte";
	import { sessionAccount, type Account } from "./account";
	import MainScreen from "./MainScreen.svelte";
	import DragBar from "./DragBar.svelte";
	import { errorMessage, isPluginRoleError } from "../errors";

	interface Props {
		build: PluginBuild;
		nle: NleBridge;
		host: HostBridge;
		// the programs to switch to, as menu items (<li>) in the program menu of the header; switching
		// is off while a render or marker action runs (PostPin Desktop)
		programs?: Snippet<[{ disabled: boolean }]>;
		// Extra sections in the account settings, such as Desktop’s worker.
		settingsSections?: Snippet;
		// room for the window buttons of a hidden title bar, off in host panels like Premiere's
		titleBarInset?: boolean;
		// fetch for the API client, e.g. Premiere's webview, where macOS blocks http and CORS applies
		fetch?: typeof globalThis.fetch;
		// uploading video files without an editing program (PostPin Desktop)
		files?: FileSource;
	}

	let {
		build,
		nle,
		host,
		programs,
		settingsSections,
		titleBarInset = true,
		fetch,
		files,
	}: Props = $props();

	// The bridges don't change during the app's lifetime
	// svelte-ignore state_referenced_locally
	setBridges({ nle, host });
	// svelte-ignore state_referenced_locally
	setBuild(build);

	let loading = $state(true);
	let account = $state<Account | null>(null);

	// the session check asks the server, which may be down, offline, or a wrong URL
	let authError = $state<string | null>(null);

	async function checkAuth() {
		loading = true;
		authError = null;
		try {
			account = sessionAccount(await host.getSession());
		} catch (error) {
			authError = `Can't reach the PostPin server at ${await host.getServerUrl()}: ${errorMessage(error)}`;
		}
		loading = false;
	}

	checkAuth();

	// svelte-ignore state_referenced_locally
	host.onSessionChanged(() => {
		window.location.reload();
	});
</script>

{#if loading}
	<DragBar />
	<main class="w-screen h-screen flex items-center justify-center">
		<span class="loading loading-lg loading-spinner"></span>
	</main>
{:else if authError}
	<DragBar />
	<div class="p-4 pt-10">
		<p>{authError}</p>
		<p class="text-sm opacity-70">Check that it's running and that you're online.</p>
		<div class="mt-2 flex gap-2">
			<button class="btn btn-sm" onclick={checkAuth}>Retry</button>
			<button class="btn btn-sm btn-ghost" onclick={() => host.logout()}>Logout</button>
		</div>
	</div>
{:else if account}
	<svelte:boundary>
		{#snippet failed(error: unknown, reset: () => void)}
			<DragBar />
			{#if isPluginRoleError(error)}
				<!-- Reviewer or Viewer access only: not an error to report, but access to ask for -->
				<div class="flex flex-col gap-3 p-4 pt-10">
					<h2 class="font-semibold">The plugin needs Editor access</h2>
					<p class="text-sm">{errorMessage(error)}</p>
					<div class="flex gap-2">
						<button class="btn btn-sm" onclick={reset}>Check again</button>
						<button class="btn btn-sm btn-ghost" onclick={() => host.logout()}>Logout</button>
					</div>
				</div>
			{:else}
				<div class="p-4 pt-10">
					An error occurred:<br />
					<pre class="whitespace-pre-wrap">{errorMessage(error)}</pre>
					<div class="flex gap-2">
						<button class="btn btn-sm" onclick={reset}>Restart</button>
						<button class="btn btn-sm btn-ghost" onclick={() => host.logout()}>Logout</button>
					</div>
				</div>
			{/if}
		{/snippet}
		<MainScreen {account} {programs} {settingsSections} {titleBarInset} {fetch} {files} />
	</svelte:boundary>
{:else}
	<DragBar />
	<Login />
{/if}
