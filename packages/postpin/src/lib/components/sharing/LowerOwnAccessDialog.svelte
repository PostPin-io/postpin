<script module lang="ts">
	import type { GrantRole } from "@postpin-io/shared/db/enums";

	/**
	 * A change to your own access to a project, timeline or export that takes something away. `where`
	 * names the place: "this project", "Trailer".
	 */
	export type OwnAccessChange =
		/** Another role on your grant */
		| { kind: "role"; from: GrantRole; to: GrantRole; where: string }
		/** Taking your grant (or all your items) back */
		| { kind: "remove"; where: string }
		/** Access to the whole project or timeline split into some places inside */
		| { kind: "limit"; where: string; type: "project" | "timeline" }
		/** Inherited access: this place taken out of it (role null), or another role here only */
		| {
				kind: "except";
				from: GrantRole;
				role: GrantRole | null;
				type: "timeline" | "export";
				above: "project" | "timeline";
		  };
</script>

<script lang="ts">
	// Asks back before you take something away from your own access to a project, timeline or export:
	// a member may only change grants they gave, so what they give up only an admin can give back.
	// The org role has its own dialog on the members page (LowerOwnRoleDialog).
	import EyeOff from "@lucide/svelte/icons/eye-off";
	import FolderPlus from "@lucide/svelte/icons/folder-plus";
	import ListChecks from "@lucide/svelte/icons/list-checks";
	import MessageSquarePlus from "@lucide/svelte/icons/message-square-plus";
	import ShieldMinus from "@lucide/svelte/icons/shield-minus";
	import Undo from "@lucide/svelte/icons/undo-2";
	import Upload from "@lucide/svelte/icons/upload";
	import Users from "@lucide/svelte/icons/users";
	import { GRANT_ROLE_LABELS, grantRoleAllows } from "#lib/roles.ts";

	let dialog = $state<HTMLDialogElement>();
	let change = $state<OwnAccessChange | null>(null);
	let resolver: ((ok: boolean) => void) | null = null;

	/** Opens the dialog; true once the change is confirmed, false if it's kept */
	export function ask(next: OwnAccessChange): Promise<boolean> {
		resolver?.(false);
		change = next;
		dialog?.showModal();
		return new Promise((resolve) => (resolver = resolve));
	}

	function done(ok: boolean) {
		const resolve = resolver;
		resolver = null;
		if (dialog?.open) dialog.close();
		resolve?.(ok);
	}

	/** What a role takes away compared to another, from the matrix in roles.ts */
	function losses(from: GrantRole, to: GrantRole | null) {
		const lost = (allowed: (role: GrantRole) => boolean) => allowed(from) && !(to && allowed(to));
		return [
			lost((r) => grantRoleAllows(r, "grant", "create")) && {
				icon: Users,
				text: "You can no longer add or remove people there.",
			},
			lost((r) => grantRoleAllows(r, "export", "upload")) && {
				icon: Upload,
				text: "You can no longer upload, rename or resolve markers there.",
			},
			lost((r) => grantRoleAllows(r, "marker", "create")) && {
				icon: MessageSquarePlus,
				text: "You can no longer leave markers there, only watch.",
			},
		].filter((l) => !!l);
	}

	const text = $derived.by(() => {
		const c = change;
		if (!c) return null;
		switch (c.kind) {
			case "role":
				return {
					title: `Make yourself ${GRANT_ROLE_LABELS[c.to]} on ${c.where}?`,
					intro: `You are ${GRANT_ROLE_LABELS[c.from]} there now.`,
					lines: losses(c.from, c.to),
					confirm: `Make me ${GRANT_ROLE_LABELS[c.to]}`,
				};
			case "remove":
				return {
					title: `Remove your own access to ${c.where}?`,
					intro: null,
					lines: [{ icon: EyeOff, text: "You can no longer open it, nor anything inside it." }],
					confirm: "Remove my access",
				};
			case "limit":
				return {
					title: `Limit your own access to ${c.where}?`,
					intro: null,
					lines: [
						{ icon: ListChecks, text: "You keep only what's checked, with the roles picked." },
						{
							icon: FolderPlus,
							text: `What's added to the ${c.type} later stays closed to you.`,
						},
					],
					confirm: "Limit my access",
				};
			case "except": {
				const later = {
					icon: FolderPlus,
					text: `What's added to the ${c.above} later stays closed to you.`,
				};
				return c.role
					? {
							title: `Make yourself ${GRANT_ROLE_LABELS[c.role]} on this ${c.type} only?`,
							intro: `You are ${GRANT_ROLE_LABELS[c.from]} there now.`,
							lines: [...losses(c.from, c.role), later],
							confirm: `Make me ${GRANT_ROLE_LABELS[c.role]}`,
						}
					: {
							title: `Remove yourself from this ${c.type}?`,
							intro: null,
							lines: [{ icon: EyeOff, text: `You can no longer open this ${c.type}.` }, later],
							confirm: "Remove me",
						};
			}
		}
	});
</script>

<!-- Closing it any other way (Escape, backdrop) keeps the access -->
<dialog class="modal" bind:this={dialog} onclose={() => done(false)}>
	{#if text}
		<div class="modal-box max-w-md">
			<h3 class="flex items-center gap-2 text-lg font-bold">
				<ShieldMinus size={20} class="shrink-0" />
				{text.title}
			</h3>
			{#if text.intro}<p class="mt-2 text-sm text-base-content/60">{text.intro}</p>{/if}
			<ul class="mt-4 grid gap-2.5 text-sm">
				{#each text.lines as line (line.text)}
					<li class="flex items-center gap-3">
						<line.icon size={18} class="shrink-0 text-base-content/60" />
						{line.text}
					</li>
				{/each}
				<li class="flex items-center gap-3">
					<Undo size={18} class="shrink-0 text-base-content/60" />
					You can't undo this yourself. Only an admin or owner can give it back.
				</li>
			</ul>
			<div class="modal-action">
				<button type="button" class="btn" onclick={() => done(false)}>Keep my access</button>
				<button type="button" class="btn btn-error" onclick={() => done(true)}>
					{text.confirm}
				</button>
			</div>
		</div>
	{/if}
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>
