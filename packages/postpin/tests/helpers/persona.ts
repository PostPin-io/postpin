import { GrantRole, OrgRole } from "@postpin-io/shared/db/enums";

/**
 * Who someone is in a test: an organization role, or REVIEWER: a member who only reviews. They
 * can't create projects, and their grants are Reviewer unless a test says otherwise (what the
 * organization role Reviewer was before roles moved to the grants).
 */
export const Persona = { ...OrgRole, REVIEWER: "REVIEWER" } as const;
export type Persona = (typeof Persona)[keyof typeof Persona];

/** The member row for a persona */
export const asMember = (p: Persona) =>
	p === Persona.REVIEWER
		? { role: OrgRole.MEMBER, canCreateProjects: false }
		: { role: p, canCreateProjects: true };

/** The role of a grant nobody picked one for: members manage, who only reviews reviews */
export const defaultGrantRole = (member: { canCreateProjects: boolean }) =>
	member.canCreateProjects ? GrantRole.MANAGER : GrantRole.REVIEWER;
