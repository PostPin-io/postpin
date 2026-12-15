import * as v from "valibot";

/** Where an invitation or invite link leads to. No exports: those are shared via share links. */
export const InviteTarget = v.variant("type", [
	v.object({ type: v.literal("organization"), id: v.string() }),
	v.object({ type: v.literal("project"), id: v.string() }),
	v.object({ type: v.literal("timeline"), id: v.string() }),
]);
export type InviteTarget = v.InferOutput<typeof InviteTarget>;

/** The DB columns for a target; org-level = both null */
export const targetColumns = (target: InviteTarget) => ({
	projectId: target.type === "project" ? target.id : null,
	timelineId: target.type === "timeline" ? target.id : null,
});

/** Where an e-mail invitation leads to: also a single export (no invite links there) */
export const InvitationTarget = v.variant("type", [
	...InviteTarget.options,
	v.object({ type: v.literal("export"), id: v.string() }),
]);
export type InvitationTarget = v.InferOutput<typeof InvitationTarget>;

/** The columns of a grant on a target; the organization itself has none */
export const grantColumns = (target: InvitationTarget) =>
	target.type === "project"
		? { projectId: target.id }
		: target.type === "timeline"
			? { timelineId: target.id }
			: target.type === "export"
				? { exportId: target.id }
				: null;

/** How long an e-mail invitation stays valid */
export const INVITATION_TTL_MS = 48 * 60 * 60 * 1000;
export const INVITATION_TTL_HOURS = INVITATION_TTL_MS / (60 * 60 * 1000);
