<script lang="ts">
	import type { FileSource, HostBridge, NleBridge } from "@postpin-io/plugin-core/bridge";
	import App from "@postpin-io/plugin-core/ui/App.svelte";
	import { productName, version } from "../../package.json";
	import HostPicker from "./HostPicker.svelte";
	import WorkerMenu from "./WorkerMenu.svelte";

	interface Props {
		nle: NleBridge;
		host: HostBridge;
		files: FileSource;
	}

	let { nle, host, files }: Props = $props();
</script>

<App build={{ product: productName, version }} {nle} {host} {files}>
	{#snippet programs({ disabled }: { disabled: boolean })}
		<HostPicker {disabled} />
	{/snippet}
	{#snippet toolbar()}
		<WorkerMenu />
	{/snippet}
</App>
