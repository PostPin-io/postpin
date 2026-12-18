<script lang="ts">
	import { tick } from "svelte";
	import type { LoginCode } from "../bridge";
	import { getBridges } from "./context";
	import { formatLoginCode } from "./format";

	const { host } = getBridges();

	let loading = $state(false);
	let cancelling = $state(false);
	let serverInput = $state<HTMLInputElement>();
	let loginButton = $state<HTMLButtonElement>();

	// Preselect the server used last time
	const [lastServerUrl, defaultServerUrl] = await Promise.all([
		host.getServerUrl(),
		host.getDefaultServerUrl(),
	]);
	let officialServer = $state(lastServerUrl === defaultServerUrl);
	let serverBaseUrl = $state(lastServerUrl === defaultServerUrl ? "" : lastServerUrl);
	let loginCode = $state<LoginCode | null>(null);
	let errorMessage = $state<string | null>(null);

	async function login(event: SubmitEvent) {
		event.preventDefault();
		if (loading) return;
		loading = true;
		errorMessage = null;
		try {
			// an empty url makes main use the hosted server of this build
			const signedIn = await host.login(officialServer ? "" : serverBaseUrl, (code) => {
				loginCode = code;
			});
			if (signedIn) return; // the session change reloads the panel
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : "Login failed";
		}
		loading = false;
		loginCode = null;
		await tick();
		(serverInput ?? loginButton)?.focus();
	}

	async function cancelLogin() {
		if (!loading || cancelling) return;
		cancelling = true;
		try {
			await host.cancelLogin();
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : "Could not cancel sign-in";
		} finally {
			cancelling = false;
		}
	}
</script>

<svelte:window
	onkeydown={(event) => {
		if (loading && event.key === "Escape" && !event.repeat && !event.isComposing) {
			event.preventDefault();
			void cancelLogin();
		}
	}}
/>

{#if loading}
	<main class="w-screen h-screen flex items-center justify-center select-none">
		<div
			class="w-96 bg-base-100 text-center flex flex-col gap-4 p-8 rounded-lg shadow-lg max-h-full overflow-y-auto"
		>
			{#if loginCode}
				<h2 class="font-bold">Continue in your browser</h2>
				<p class="text-sm text-base-content/70">
					Approve the sign-in in the browser window that just opened. If it didn't open, go to
					<span class="font-semibold wrap-anywhere select-text">{loginCode.verificationUri}</span> and
					enter this code:
				</p>
				<div class="rounded-box bg-base-200 py-4 font-mono text-2xl tracking-widest select-all">
					{formatLoginCode(loginCode.userCode)}
				</div>
			{/if}
			<span class="loading loading-md loading-spinner mx-auto"></span>
			{#if errorMessage}
				<div class="alert alert-error text-sm select-text" role="alert">{errorMessage}</div>
			{/if}
			<button
				type="button"
				class="btn btn-block"
				disabled={cancelling}
				onclick={cancelLogin}
				aria-keyshortcuts="Escape"
			>
				Cancel
			</button>
		</div>
	</main>
{:else}
	<main class="w-screen h-screen flex items-center justify-center select-none">
		<form
			class="w-96 bg-base-100 text-center flex flex-col gap-4 p-8 rounded-lg shadow-lg"
			onsubmit={login}
		>
			<h2 class="font-bold">Login to PostPin</h2>
			<p class="text-sm text-base-content/70 mb-2">Welcome to PostPin!</p>

			<label class="label">
				<input type="checkbox" class="toggle" bind:checked={officialServer} />
				Use hosted PostPin server
			</label>

			{#if !officialServer}
				<p class="text-sm text-base-content/70 mb-2">
					You can use your own PostPin server by entering the URL below.
				</p>
				<input
					type="text"
					inputmode="url"
					enterkeyhint="go"
					aria-label="PostPin Server URL"
					placeholder="PostPin Server URL"
					class="input input-bordered w-full"
					bind:this={serverInput}
					bind:value={serverBaseUrl}
				/>
			{/if}

			{#if errorMessage}
				<div class="alert alert-error text-sm select-text" role="alert">{errorMessage}</div>
			{/if}

			<button bind:this={loginButton} type="submit" class="btn btn-block btn-primary">Login</button>
		</form>
	</main>
{/if}
