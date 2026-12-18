<script lang="ts">
	import { matchesSearch } from "#lib/search.ts";
	import RelativeTime from "#lib/components/layout/RelativeTime.svelte";
	import ExportThumbnail from "#lib/components/exports/ExportThumbnail.svelte";
	import PageMeta from "#lib/components/layout/PageMeta.svelte";
	import { page } from "$app/state";
	import { onMount } from "svelte";
	import { MediaQuery } from "svelte/reactivity";
	import { getExportList, getTimelineName } from "./exportlist.remote.ts";
	import { getUrl } from "#lib/components/review/export-view.remote.ts";
	import RenameExportModal from "#lib/components/exports/RenameExportModal.svelte";
	import DeleteExportModal from "#lib/components/exports/DeleteExportModal.svelte";
	import ShareLinksDialog from "#lib/components/sharing/ShareLinksDialog.svelte";
	import AccessDialog from "#lib/components/sharing/AccessDialog.svelte";
	import AccessStack from "#lib/components/sharing/AccessStack.svelte";
	import UserGroup from "@lucide/svelte/icons/user-group";
	import UploadHintModal from "#lib/components/exports/UploadHintModal.svelte";
	import UploadModal from "#lib/components/exports/UploadModal.svelte";
	import UploadDropOverlay from "#lib/components/exports/UploadDropOverlay.svelte";
	import ExportUploadStatus from "#lib/components/exports/ExportUploadStatus.svelte";
	import { uploads } from "#lib/upload/uploads.svelte.ts";
	import { heldUpload } from "#lib/upload/held-upload.svelte.ts";
	import { formatByteSize } from "@postpin-io/shared/logic/bytes";

	import ChevronUp from "@lucide/svelte/icons/chevron-up";
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import Ellipsis from "@lucide/svelte/icons/ellipsis";
	import Info from "@lucide/svelte/icons/info";
	import FileDown from "@lucide/svelte/icons/file-down";
	import Link from "@lucide/svelte/icons/link";
	import Pencil from "@lucide/svelte/icons/pencil";
	import Trash from "@lucide/svelte/icons/trash";
	import Upload from "@lucide/svelte/icons/upload";

	let viewMode: "table" | "card" = $state("card");
	// Tables don't fit on phones: show cards there, but keep the stored choice for desktop
	const isMobile = new MediaQuery("max-width: 767px");
	const shownView = $derived.by(() => (isMobile.current ? "card" : viewMode));
	type SortField = "name" | "created" | "updated";
	const sortFields: { value: SortField; label: string }[] = [
		{ value: "name", label: "Name" },
		{ value: "updated", label: "Updated" },
		{ value: "created", label: "Created" },
	];
	let sortField: SortField = $state("updated");
	let sortDirection: "asc" | "desc" = $state("desc");
	let searchQuery = $state("");
	let loadingStatus = $state(true);

	let renameExportDialog: RenameExportModal | null = null;
	let deleteExportDialog: DeleteExportModal | null = null;
	let sharingDialog: ShareLinksDialog | null = null;
	let accessDialog: AccessDialog | null = null;
	let uploadHintDialog: UploadHintModal | null = $state(null);
	let uploadDialog: UploadModal | null = $state(null);

	const exportList = $derived(await getExportList(page.params.timeline || ""));
	let exports = $derived(exportList.exports);
	// The access column only where there's a list they may open
	const showAccess = $derived(exports.some((e) => e.access));

	// Uploads and processing change the list on their own: look again every few seconds meanwhile
	const busy = $derived(
		exports.some((e) => e.media?.status === "PENDING" || e.media?.status === "PROCESSING") ||
			uploads.running.some((u) => u.timelineId === page.params.timeline),
	);
	$effect(() => {
		if (!busy) return;
		const interval = setInterval(() => {
			void getExportList(page.params.timeline || "").refresh();
		}, 3000);
		return () => clearInterval(interval);
	});
	let timelineName = $derived(await getTimelineName(page.params.timeline || ""));

	// A video dropped on the projects or timelines, and this timeline was chosen for it. The dialog
	// only exists when the user may upload here, otherwise the video stays held.
	$effect(() => {
		if (!uploadDialog || !heldUpload.file) return;
		const file = heldUpload.take();
		if (file) uploadDialog.open(file);
	});

	function sortBy(field: typeof sortField) {
		if (sortField == field) {
			sortDirection = sortDirection == "asc" ? "desc" : "asc";
		} else {
			sortField = field;
		}
	}

	function exportUrl(id: string) {
		return `/projects/${page.params.project}/timelines/${page.params.timeline}/exports/${id}`;
	}

	function closeMenu(id: string) {
		document.getElementById(`export-menu-${id}`)?.hidePopover();
	}

	function shareExport(id: string) {
		closeMenu(id);
		sharingDialog?.open({
			projectId: page.params.project!,
			timelineId: page.params.timeline!,
			exportId: id,
		});
	}

	function openAccess(id: string) {
		closeMenu(id);
		accessDialog?.open({
			projectId: page.params.project!,
			timelineId: page.params.timeline!,
			exportId: id,
		});
	}

	function showInfo(id: string) {
		closeMenu(id);
		document.getElementById(`export-info-${id}`)?.showPopover();
	}

	function renameExport(singleExport: (typeof exports)[number]) {
		closeMenu(singleExport.id);
		renameExportDialog?.open(singleExport);
	}

	function deleteExport(singleExport: (typeof exports)[number]) {
		closeMenu(singleExport.id);
		deleteExportDialog?.open(singleExport);
	}

	onMount(() => {
		const storedMode = localStorage.getItem("ExportsView");
		const storedFieldStatus = localStorage.getItem("SortFieldStatus");
		const storedDirectionStatus = localStorage.getItem("SortDirectionStatus");

		viewMode = storedMode == "table" ? "table" : "card";
		sortDirection = storedDirectionStatus == "desc" ? "desc" : "asc";
		if (
			storedFieldStatus == "name" ||
			storedFieldStatus == "updated" ||
			storedFieldStatus == "created"
		) {
			sortField = storedFieldStatus;
		}
		loadingStatus = false;
	});

	$effect(() => {
		localStorage.setItem("ExportsView", viewMode);
	});
	$effect(() => {
		localStorage.setItem("SortFieldStatus", sortField);
	});
	$effect(() => {
		localStorage.setItem("SortDirectionStatus", sortDirection);
	});
</script>

<PageMeta title="{timelineName} exports" description="The exports of {timelineName}." />

<!--
	One dropdown for all actions of an export, in the same groups as on projects and timelines:
	open, then sharing, then edit.
	Uses daisyUI 5's popover API: the menu lives in the browser's top layer,
	so overflow containers (table, card) don't clip it.
-->
{#snippet actionsMenu(singleExport: (typeof exports)[number], exportHref: string)}
	<button
		type="button"
		class="btn badge shrink-0 badge-ghost"
		aria-label="Export actions"
		popovertarget="export-menu-{singleExport.id}"
		style="anchor-name: --export-anchor-{singleExport.id}"
	>
		<Ellipsis />
	</button>

	<ul
		id="export-menu-{singleExport.id}"
		popover
		class="menu dropdown dropdown-end z-50 w-56 rounded-box bg-base-100 p-2 text-left shadow-lg"
		style="position-anchor: --export-anchor-{singleExport.id}"
	>
		<li>
			<a href={exportHref}>
				<FileDown class="size-4" />
				Open export
			</a>
		</li>
		{#if singleExport.storage}
			<li>
				<button type="button" onclick={() => showInfo(singleExport.id)}>
					<Info class="size-4" />
					Info
				</button>
			</li>
		{/if}
		{#if singleExport.canGrant}
			<li class="mt-1 border-t border-base-300 pt-1">
				<button type="button" onclick={() => openAccess(singleExport.id)}>
					<UserGroup class="size-4" />
					Access
				</button>
			</li>
		{/if}
		{#if singleExport.canShare}
			<li class={singleExport.canGrant ? "" : "mt-1 border-t border-base-300 pt-1"}>
				<button type="button" onclick={() => shareExport(singleExport.id)}>
					<Link class="size-4" />
					Share links
				</button>
			</li>
		{/if}
		{#if singleExport.canRename}
			<li class="mt-1 border-t border-base-300 pt-1">
				<button type="button" onclick={() => renameExport(singleExport)}>
					<Pencil class="size-4" />
					Rename export
				</button>
			</li>
		{/if}
		{#if singleExport.canDelete}
			<li class={singleExport.canRename ? "" : "mt-1 border-t border-base-300 pt-1"}>
				<button type="button" class="text-error" onclick={() => deleteExport(singleExport)}>
					<Trash class="size-4" />
					Delete export
				</button>
			</li>
		{/if}
	</ul>

	<!-- The size of the export's files, opened from the menu's "Info" at the same anchor -->
	{#if singleExport.storage}
		{@const storage = singleExport.storage}
		<div
			id="export-info-{singleExport.id}"
			popover
			class="dropdown dropdown-end z-50 w-56 rounded-box bg-base-100 p-3 text-sm shadow-lg"
			style="position-anchor: --export-anchor-{singleExport.id}"
		>
			<h3 class="mb-2 font-semibold">Storage</h3>
			<dl class="space-y-1 tabular-nums">
				{#each storage.files as file (file.label)}
					<div class="flex justify-between gap-4 text-base-content/70">
						<dt>{file.label}</dt>
						<dd>{formatByteSize(file.size)}</dd>
					</div>
				{/each}
				<div class="flex justify-between gap-4 border-t border-base-300 pt-1 font-medium">
					<dt>Total</dt>
					<dd>{formatByteSize(storage.total)}</dd>
				</div>
			</dl>
		</div>
	{/if}
{/snippet}

{#snippet chevronToggle(field: typeof sortField)}
	{#if sortField == field}
		{#if sortDirection == "asc"}
			<ChevronUp size={15} />
		{:else}
			<ChevronDown size={15} />
		{/if}
	{/if}
{/snippet}

<div class="flex h-full w-full flex-col gap-4 md:gap-6 md:p-6">
	{#if loadingStatus}
		<div class="flex flex-1 items-center justify-center" role="status" aria-live="polite">
			<div
				class="flex w-full max-w-sm flex-col items-center gap-4 rounded-2xl border border-base-300 bg-base-100 px-8 py-10 text-center shadow-lg"
			>
				<span class="loading loading-lg loading-spinner text-primary" aria-hidden="true"></span>
				<div>
					<p class="text-lg font-semibold">Loading your exports</p>
					<p class="mt-1 text-sm text-base-content/70">
						Please wait while we get everything ready.
					</p>
				</div>
			</div>
		</div>
	{:else}
		<header
			class="flex flex-col gap-3 border-b border-base-300 pb-4 md:flex-row md:items-center md:justify-between"
		>
			<div class="flex gap-2">
				<h1 class="text-2xl font-bold">Your Exports</h1>
				{#if exportList.canUpload}
					<button
						class="btn rounded-full btn-sm"
						aria-label="Upload a video"
						title="Upload a video, or drop one anywhere on this page"
						onclick={() => uploadHintDialog?.open()}
					>
						<Upload size={16} />
					</button>
				{/if}
			</div>

			<div class="flex flex-wrap items-baseline gap-3 max-md:w-full">
				<div class="flex flex-wrap items-center gap-2 max-md:flex-1">
					<input
						type="search"
						placeholder="Search exports"
						aria-label="Search exports"
						class="input input-sm max-md:w-full"
						bind:value={searchQuery}
					/>
				</div>
				<button
					type="button"
					class="flex self-center"
					onclick={() => {
						sortDirection = sortDirection == "asc" ? "desc" : "asc";
					}}
				>
					{#if sortDirection == "asc"}
						<ChevronUp />
					{:else}
						<ChevronDown />
					{/if}
				</button>

				<div class="join max-md:hidden" role="group" data-guide="navigation/views">
					<button
						class="btn join-item btn-sm"
						class:btn-active={viewMode === "table"}
						aria-pressed={viewMode === "table"}
						onclick={() => (viewMode = "table")}>Table</button
					>
					<button
						class="btn join-item btn-sm"
						class:btn-active={viewMode === "card"}
						aria-pressed={viewMode === "card"}
						onclick={() => (viewMode = "card")}>Cards</button
					>
				</div>

				<div
					class="dropdown dropdown-end"
					onfocusout={(event) => {
						// Collapse the submenu once focus leaves the dropdown
						const next = event.relatedTarget as Node | null;
						if (next && event.currentTarget.contains(next)) return;
						event.currentTarget.querySelectorAll("details").forEach((d) => (d.open = false));
					}}
				>
					<div
						tabindex="0"
						role="button"
						class="btn btn-circle btn-ghost"
						aria-label="Sort options"
						data-guide="navigation/sort"
					>
						<Ellipsis class="h-6 w-6" />
					</div>
					<ul
						tabindex="-1"
						class="menu dropdown-content z-10 w-52 rounded-box bg-base-100 p-2 shadow-sm"
					>
						<li>
							<details>
								<summary>Sort by</summary>
								<ul>
									{#each sortFields as field (field.value)}
										<li>
											<a
												class={sortField === field.value ? "menu-active" : ""}
												onclick={() => (sortField = field.value)}>{field.label}</a
											>
										</li>
									{/each}
								</ul>
							</details>
						</li>
					</ul>
				</div>
			</div>
		</header>

		{@const query = searchQuery.trim()}
		{@const emptyMessage = query ? "No exports match your search." : "No exports yet."}
		{@const sortedExports = exports
			.filter((item) => matchesSearch(item.name, query))
			.sort((a, b) => {
				const comparison =
					sortField === "name"
						? a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
						: sortField === "created"
							? a.createdAt.getTime() - b.createdAt.getTime()
							: a.updatedAt.getTime() - b.updatedAt.getTime();

				return (sortDirection == "asc" ? 1 : -1) * comparison || a.id.localeCompare(b.id);
			})}

		{@const firstExport = sortedExports[0]?.id}

		{#if shownView === "table"}
			<div
				class="overflow-x-auto rounded-box border border-base-content/10 bg-base-100 shadow"
				data-guide="navigation/exports"
			>
				<table class="table table-zebra">
					<thead>
						<tr>
							<th class="w-44"><span class="sr-only">Thumbnail</span></th>
							<th>
								<button
									type="button"
									class="flex cursor-pointer items-center gap-1 select-none hover:text-base-content"
									onclick={() => sortBy("name")}
								>
									Name {@render chevronToggle("name")}
								</button>
							</th>
							<th>
								<button
									type="button"
									class="flex cursor-pointer items-center gap-1 select-none hover:text-base-content"
									onclick={() => sortBy("updated")}
								>
									Updated {@render chevronToggle("updated")}
								</button>
							</th>
							<th>
								<button
									type="button"
									class="flex cursor-pointer items-center gap-1 select-none hover:text-base-content"
									onclick={() => sortBy("created")}
								>
									Created {@render chevronToggle("created")}
								</button>
							</th>
							{#if showAccess}<th>Access</th>{/if}
							<th><span class="sr-only">Actions</span></th>
						</tr>
					</thead>

					<tbody>
						{#each sortedExports as singleExport (singleExport.id)}
							{@const exportHref = exportUrl(singleExport.id)}

							<tr class="hover:bg-base-200/60 [&>td]:align-middle">
								<td class="w-44">
									<div class="aspect-video w-36 overflow-hidden rounded-md bg-base-300">
										{#if singleExport.media?.status === "COMPLETED"}
											<a
												href={exportHref}
												class="group relative block size-full"
												aria-label="Open {singleExport.name}"
											>
												<ExportThumbnail
													blurhash={singleExport.media.thumbnail?.blurhash}
													src={await getUrl({ mediaId: singleExport.media.id, type: "thumbnail" })}
													alt="Thumbnail of {singleExport.name}"
													aspect={singleExport.media.aspect}
												/>
											</a>
										{:else}
											<ExportUploadStatus
												exportId={singleExport.id}
												media={singleExport.media}
												processingStep={singleExport.processingStep}
												clientUpload={singleExport.clientUpload}
												canUpload={exportList.canUpload}
												compact
											/>
										{/if}
									</div>
								</td>

								<td class="max-w-xs font-medium break-words">
									<a
										href={exportHref}
										class="link link-hover"
										data-guide={singleExport.id === firstExport
											? "navigation/open-export"
											: undefined}>{singleExport.name}</a
									>
								</td>

								<td class="whitespace-nowrap text-base-content/70">
									<RelativeTime date={singleExport.updatedAt} />
								</td>
								<td class="whitespace-nowrap text-base-content/70">
									{new Date(singleExport.createdAt).toLocaleDateString()}
								</td>
								{#if showAccess}
									<td>
										{#if singleExport.access}
											<AccessStack
												preview={singleExport.access}
												onclick={() => openAccess(singleExport.id)}
											/>
										{/if}
									</td>
								{/if}

								<td class="text-right whitespace-nowrap">
									<div class="flex items-center justify-end gap-2">
										<a href={exportHref} class="btn btn-primary btn-sm">Open</a>
										{@render actionsMenu(singleExport, exportHref)}
									</div>
								</td>
							</tr>
						{:else}
							<tr>
								<td colspan={showAccess ? 6 : 5} class="py-8 text-center text-base-content/70"
									>{emptyMessage}</td
								>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else}
			<div
				class="grid w-full grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
				data-guide="navigation/exports"
			>
				{#each sortedExports as singleExport (singleExport.id)}
					{@const exportHref = exportUrl(singleExport.id)}

					<article class="card h-full bg-base-100 shadow-xl">
						<figure class="group relative aspect-video overflow-hidden bg-base-300">
							{#if singleExport.media?.status === "COMPLETED"}
								<a href={exportHref} class="block size-full" aria-label="Open {singleExport.name}">
									<ExportThumbnail
										blurhash={singleExport.media.thumbnail?.blurhash}
										src={await getUrl({ mediaId: singleExport.media.id, type: "thumbnail" })}
										alt="Thumbnail of {singleExport.name}"
										aspect={singleExport.media.aspect}
									/>
								</a>
							{:else}
								<ExportUploadStatus
									exportId={singleExport.id}
									media={singleExport.media}
									processingStep={singleExport.processingStep}
									clientUpload={singleExport.clientUpload}
									canUpload={exportList.canUpload}
								/>
							{/if}
						</figure>

						<div class="card-body">
							<h2 class="card-title flex items-center justify-between gap-2">
								<a
									href={exportHref}
									data-guide={singleExport.id === firstExport
										? "navigation/open-export"
										: undefined}
									class="min-w-0 flex-1 link truncate link-hover"
									title={singleExport.name}
								>
									{singleExport.name}
								</a>
								{@render actionsMenu(singleExport, exportHref)}
							</h2>
							<dl class="space-y-1 text-sm text-base-content/70">
								<div class="flex justify-between gap-4">
									<dt>Last updated</dt>
									<dd><RelativeTime date={singleExport.updatedAt} compact /></dd>
								</div>
								<div class="flex justify-between gap-4">
									<dt>Created</dt>
									<dd>{new Date(singleExport.createdAt).toLocaleDateString()}</dd>
								</div>
							</dl>

							<div class="mt-4 card-actions items-center justify-end">
								{#if singleExport.access}
									<AccessStack
										class="me-auto"
										preview={singleExport.access}
										onclick={() => openAccess(singleExport.id)}
									/>
								{/if}
								<a href={exportHref} class="btn btn-primary btn-sm">Open</a>
							</div>
						</div>
					</article>
				{:else}
					<p class="text-base-content/70">{emptyMessage}</p>
				{/each}
			</div>
		{/if}
	{/if}
</div>

<RenameExportModal bind:this={renameExportDialog} />
<DeleteExportModal bind:this={deleteExportDialog} />
<ShareLinksDialog bind:this={sharingDialog} />
<AccessDialog bind:this={accessDialog} />
{#if exportList.canUpload}
	<UploadHintModal bind:this={uploadHintDialog} onmanual={() => uploadDialog?.open()} />
	<UploadModal
		bind:this={uploadDialog}
		projectId={page.params.project!}
		timelineId={page.params.timeline!}
	/>
	<!-- A dropped video is a clear choice for the web upload: no plugin hint first -->
	<UploadDropOverlay ondropped={(file) => uploadDialog?.open(file)}>
		It becomes a new export of <span class="font-medium text-base-content">{timelineName}</span>.
	</UploadDropOverlay>
{/if}
