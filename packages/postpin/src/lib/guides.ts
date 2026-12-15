/**
 * PostPin Guides: tutorials teach the essential mechanics step by step (full screen), tours explain a
 * single feature (popovers, everything else dimmed). What each guide does is specified in
 * docs/guides/; the ids here are the file names there and the keys of the stored progress.
 */

import { OrgRole } from "@postpin-io/shared/db/enums";
import {
	hasRoleOrHigher,
	ORG_ROLE_LABELS,
	orgRoleAllows,
	type Action,
	type Area,
} from "#lib/roles.ts";

export type GuideType = "tutorial" | "tour";

export interface Guide {
	id: string;
	type: GuideType;
	/**
	 * automatic: starts on its own once its prerequisites are met (tutorials, and the tour that
	 * explains the guide system). manual: started with its guide button at the feature.
	 */
	trigger: "automatic" | "manual";
	title: string;
	/** One sentence for the PostPin Guides page */
	description: string;
	/** Shown on the PostPin Guides page after "Start" when there's nothing to start it on */
	restartHint: string;
	/**
	 * How the PostPin Guides page starts it, always where its first step is: on a fixed page
	 * (`href`), right there (`here`: its first step is in the header or on the guides page), or on
	 * a page the server picks (`found`: `getGuideStart`, e.g. an export the user may share or
	 * leave markers on)
	 */
	startFrom: { href: "/(root)/dashboard" } | "here" | "found";
	/**
	 * The lowest role in the active organization that can do the guide at all, e.g. Member for
	 * anything with an upload (docs/guides/README.md, rule 17). Lower roles see it greyed out.
	 * null: everyone, also without an organization yet
	 */
	minRole: OrgRole | null;
	/**
	 * Beyond the role, what the member must be allowed: starting projects of their own
	 * (`canCreateProjects`), or using the plugins (Editor or Manager on a project or timeline in the
	 * active organization, roles.ts `mayUsePluginsIn`). Without it the guide is locked like below
	 * its role.
	 */
	needs?: "createProjects" | "plugins" | "markers";
	/**
	 * The right of the permission matrix it is about, when there is one: `minRole` must be the
	 * lowest role that has it (checked by a test, so the two can't drift apart)
	 */
	permission?: { [A in Area]: [A, Action<A>] }[Area];
	/** Also for someone in no organization yet: first-upload creates one, as its owner */
	withoutOrganization?: true;
	/**
	 * Runs on an export, and `permission` is checked there: the access on that export decides it
	 * (a Viewer leaves no markers). No automatic start and no guide button where the user lacks
	 * it (`getGuidesOnExport`)
	 */
	onExport?: true;
}

export const GUIDES = [
	{
		id: "first-upload",
		type: "tutorial",
		trigger: "automatic",
		title: "Your first upload",
		description:
			"Create your organization, a project and a timeline, and upload your first export.",
		restartHint: "Starts on the dashboard.",
		startFrom: { href: "/(root)/dashboard" },
		minRole: OrgRole.MEMBER,
		needs: "createProjects",
		permission: ["project", "create"],
		withoutOrganization: true,
	},
	{
		id: "first-review",
		type: "tutorial",
		trigger: "automatic",
		title: "Your first review",
		description:
			"Leave a marker on a frame, give it a category, jump between markers and reply to one.",
		restartHint: "Needs an export you can leave markers on: it starts there.",
		startFrom: "found",
		minRole: null,
		needs: "markers",
		permission: ["marker", "create"],
		onExport: true,
	},
	{
		id: "install-resolve",
		type: "tutorial",
		trigger: "automatic",
		title: "Installing the Resolve plugin",
		description:
			"Install the PostPin plugin in DaVinci Resolve Studio on macOS or Windows and sign it in.",
		restartHint: "Starts right here.",
		startFrom: "here",
		minRole: OrgRole.MEMBER,
		needs: "plugins",
		permission: ["plugin", "use"],
	},
	{
		id: "install-premiere",
		type: "tutorial",
		trigger: "automatic",
		title: "Installing the Premiere Pro plugin",
		description: "Install the PostPin panel in Premiere Pro on macOS or Windows and sign it in.",
		restartHint: "Starts right here.",
		startFrom: "here",
		minRole: OrgRole.MEMBER,
		needs: "plugins",
		permission: ["plugin", "use"],
	},
	{
		id: "install-aftereffects",
		type: "tutorial",
		trigger: "automatic",
		title: "Installing the After Effects plugin",
		description: "Install the PostPin panel in After Effects on macOS or Windows and sign it in.",
		restartHint: "Starts right here.",
		startFrom: "here",
		minRole: OrgRole.MEMBER,
		needs: "plugins",
		permission: ["plugin", "use"],
	},
	{
		id: "install-desktop",
		type: "tutorial",
		trigger: "automatic",
		title: "Installing PostPin Desktop",
		description:
			"Install PostPin Desktop for Pro Tools, REAPER, Baselight, FilmCraft, EffectCraft or SoundCraft on macOS, Windows or Linux, connect it and sign it in.",
		restartHint: "Starts right here.",
		startFrom: "here",
		minRole: OrgRole.MEMBER,
		needs: "plugins",
		permission: ["plugin", "use"],
	},
	{
		id: "sync-to-nle",
		type: "tutorial",
		trigger: "automatic",
		title: "Using the plugin",
		description:
			"The plugin's panel: where exports go, and markers from PostPin into your program and back.",
		restartHint: "Needs an export with markers: it starts on the dashboard.",
		startFrom: "found",
		minRole: OrgRole.MEMBER,
		needs: "plugins",
		permission: ["plugin", "use"],
	},
	{
		id: "postpin-guides",
		type: "tour",
		trigger: "automatic",
		title: "PostPin Guides",
		description: "How guides work: the guide buttons, this page, and switching guides off.",
		restartHint: "Starts right here.",
		startFrom: "here",
		minRole: null,
	},
	{
		id: "navigation",
		type: "tour",
		trigger: "manual",
		title: "Finding your way",
		description:
			"From the dashboard through projects and timelines to an export, and back with the breadcrumbs.",
		restartHint: "Starts at the dashboard button in the header.",
		startFrom: "here",
		minRole: null,
	},
	{
		id: "share-link",
		type: "tour",
		trigger: "manual",
		title: "Share links",
		description: "Share an export with people who don't have an account.",
		restartHint:
			"Needs an export you may share: its guide button is back next to the share button.",
		startFrom: "found",
		minRole: OrgRole.MEMBER,
		permission: ["shareLink", "create"],
		onExport: true,
	},
	{
		id: "invite-team",
		type: "tour",
		trigger: "manual",
		title: "Inviting your team",
		description: "Invite people into your organization by e-mail or with an invite link.",
		restartHint: "Starts in the members settings.",
		startFrom: "found",
		minRole: OrgRole.ADMIN,
		// No `permission`: invitation.create is a Member right too (on their projects); inviting into
		// the organization itself is for the org-wide roles, which the matrix doesn't express
	},
	{
		id: "project-access",
		type: "tour",
		trigger: "manual",
		title: "Project access",
		description: "Give people access to just one project, timeline or export: by name or e-mail.",
		restartHint: "Needs a project, timeline or export you may give access to: it starts there.",
		startFrom: "found",
		minRole: OrgRole.MEMBER,
		permission: ["grant", "create"],
	},
	{
		id: "marker-ranges",
		type: "tour",
		trigger: "manual",
		title: "Marker ranges",
		description:
			"Move a marker on the timeline, stretch it into a range and set start and end to the frame.",
		restartHint:
			"Needs an export you can leave markers on: its guide button is in the timeline toolbar.",
		startFrom: "found",
		minRole: null,
		needs: "markers",
		permission: ["marker", "create"],
		onExport: true,
	},
] as const satisfies readonly Guide[];

export type GuideId = (typeof GUIDES)[number]["id"];

/**
 * What the user may do in the active organization, as far as guides care (rule 17). Without an
 * organization there is no role; creating one makes them its owner, so they may do both.
 */
export type GuideAbilities = {
	role: OrgRole | null;
	canCreateProjects: boolean;
	usesPlugins: boolean;
	/** Reviewer access or more somewhere in the organization: not only Viewer */
	leavesMarkers: boolean;
};

/**
 * Whether the user can do the guide at all (rule 17): their role, and what it `needs`. Without an
 * organization: only what everyone can do, and what creates the organization.
 */
export function roleCanDo(guide: Guide, abilities: GuideAbilities): boolean {
	if (guide.needs === "createProjects" && !abilities.canCreateProjects) return false;
	if (guide.needs === "plugins" && !abilities.usesPlugins) return false;
	if (guide.needs === "markers" && !abilities.leavesMarkers) return false;
	if (guide.minRole === null) return true;
	if (abilities.role === null) return !!guide.withoutOrganization;
	return hasRoleOrHigher(abilities.role, guide.minRole);
}

/** Why a guide is locked, for the PostPin Guides page ("Needs …") */
export function lockReason(guide: Guide, abilities: GuideAbilities): string {
	if (guide.needs === "createProjects" && !abilities.canCreateProjects)
		return "the right to create projects";
	if (guide.needs === "plugins" && !abilities.usesPlugins)
		return "Editor access to a project or timeline";
	if (guide.needs === "markers" && !abilities.leavesMarkers) return "Reviewer access to a project";
	return `the ${guide.minRole ? ORG_ROLE_LABELS[guide.minRole] : ""} role`;
}

/** The lowest role that has the matrix right, for checking `minRole` against it */
export function lowestRoleWith(permission: NonNullable<Guide["permission"]>): OrgRole | null {
	const ranked = [OrgRole.MEMBER, OrgRole.ADMIN, OrgRole.OWNER];
	const [area, action] = permission;
	return ranked.find((r) => orgRoleAllows(r, area, action as never)) ?? null;
}
export const GUIDE_IDS = GUIDES.map((g) => g.id) as [GuideId, ...GuideId[]];

/**
 * One look per type, so the color tells a tutorial from a tour (not one guide from another).
 * Full class names: Tailwind only finds classes written out in the source.
 */
export const GUIDE_STYLE = {
	tutorial: {
		label: "Tutorial",
		badge: "badge-primary",
		button: "btn-primary",
		text: "text-primary",
		ring: "ring-primary",
		border: "border-l-primary",
		dot: "bg-primary",
		tile: "bg-primary/15",
	},
	tour: {
		label: "Tour",
		badge: "badge-accent",
		button: "btn-accent",
		text: "text-accent",
		ring: "ring-accent",
		border: "border-l-accent",
		dot: "bg-accent",
		tile: "bg-accent/15",
	},
} as const satisfies Record<GuideType, Record<string, string>>;

/** The attribute a guide step points at: `data-guide="<guide-id>/<step-id>"` */
export const guideAnchor = (guideId: GuideId, stepId: string) => `${guideId}/${stepId}`;
