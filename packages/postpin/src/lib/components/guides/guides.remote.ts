import { command, getRequestEvent, query } from "$app/server";
import { error } from "@sveltejs/kit";
import * as v from "valibot";
import { Prisma } from "@postpin-io/shared/db";
import { GuideStatus } from "@postpin-io/shared/db/enums";
import { prisma } from "#lib/server/database.ts";
import {
	accessChecker,
	accessibleExports,
	accessibleProjects,
	accessibleTimelines,
	authorize,
	getActiveMember,
} from "#lib/server/org-access.ts";
import { can, isOrgWide, mayLeaveMarkersIn, mayUsePluginsIn } from "#lib/roles.ts";
import { DEVICE_CLIENTS } from "#lib/device-clients.ts";
import { GUIDE_IDS, type GuideAbilities, type GuideId } from "#lib/guides.ts";
import { programByClient, programByHost } from "#lib/plugin-programs.ts";
import type { MarkerSetSideSummary, MarkerSetSummary } from "@postpin-io/shared/logic/marker-sets";

// All of these are about the signed-in user's own progress: no target to authorize, but a session
// is a must (/_app/remote/ is a public path).
function requireUser() {
	const { user } = getRequestEvent().locals;
	if (!user) error(401, "Not signed in");
	return user;
}

export interface GuideProgressEntry {
	status: GuideStatus;
	step: string | null;
	context: Record<string, string> | null;
}

/** The user's progress by guide id; a guide without an entry was never started */
export const getGuideProgress = query(async () => {
	const { id } = requireUser();
	const rows = await prisma.guideProgress.findMany({
		where: { userId: id, guideId: { in: GUIDE_IDS } },
		select: { guideId: true, status: true, step: true, context: true },
	});
	return Object.fromEntries(
		rows.map((r) => [
			r.guideId,
			{
				status: r.status,
				step: r.step,
				context: (r.context ?? null) as Record<string, string> | null,
			},
		]),
	) as Partial<Record<GuideId, GuideProgressEntry>>;
});

/** Ids the guide made on the way (a project, a timeline); only short strings */
const Context = v.record(v.pipe(v.string(), v.maxLength(64)), v.pipe(v.string(), v.maxLength(200)));

export const saveGuideProgress = command(
	v.object({
		guideId: v.picklist(GUIDE_IDS),
		status: v.enum(GuideStatus),
		step: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(64)))),
		context: v.optional(v.nullable(Context)),
	}),
	async ({ guideId, status, step, context }) => {
		const { id } = requireUser();
		// Done or skipped: nothing left to resume
		const finished = status !== GuideStatus.STARTED;
		const data = {
			status,
			step: finished ? null : (step ?? null),
			// left out: keeps the stored context; a Json column is cleared with DbNull, not null
			context: finished || context === null ? Prisma.DbNull : context,
		};
		await prisma.guideProgress.upsert({
			where: { userId_guideId: { userId: id, guideId } },
			create: { userId: id, guideId, ...data },
			update: data,
		});
		await getGuideProgress().refresh();
	},
);

/** PostPin Guides page: as if never started (a tour gets its guide button back) */
export const restartGuide = command(v.picklist(GUIDE_IDS), async (guideId) => {
	const { id } = requireUser();
	await prisma.guideProgress.deleteMany({ where: { userId: id, guideId } });
	await getGuideProgress().refresh();
});

/** Off: nothing starts on its own and there are no guide buttons; the guides page still works */
export const getGuidesEnabled = query(async () => {
	const { id } = requireUser();
	const { guidesEnabled } = await prisma.user.findUniqueOrThrow({
		where: { id },
		select: { guidesEnabled: true },
	});
	return guidesEnabled;
});

export const setGuidesEnabled = command(v.boolean(), async (enabled) => {
	const { id } = requireUser();
	await prisma.user.update({ where: { id }, data: { guidesEnabled: enabled } });
	await getGuidesEnabled().refresh();
});

/** What a guide needs on the export it starts on: sharing it, or leaving markers on it */
const START_RIGHTS = {
	"share-link": ["shareLink", "create"],
	"first-review": ["marker", "create"],
	"marker-ranges": ["marker", "create"],
} as const;

/**
 * Which of the guides that run on an export (`onExport` in GUIDES) the user may do on this one
 * (rule 17): the right is decided by their access there, and a Viewer leaves no markers. The
 * guide buttons and GuideHost ask it on the review page; guides not listed are none of its business.
 */
export const getGuidesOnExport = query(
	v.string(),
	async (exportId): Promise<Partial<Record<GuideId, boolean>>> => {
		// the grant that lets them read the export decides what else they may do on it
		const { member, grant } = await authorize("export", "read", { type: "export", id: exportId });
		return Object.fromEntries(
			Object.entries(START_RIGHTS).map(([id, [area, action]]) => [
				id,
				can(member.role, area, action as never, { grant }),
			]),
		);
	},
);

/**
 * Whether the plugins work on this timeline for the user (Editor or Manager there, owners and
 * admins): the plugin question on its export list only comes where they do.
 */
export const getPluginUsableOn = query(v.string(), async (timelineId) => {
	const { member, target } = await authorize(
		"timeline",
		"read",
		{ type: "timeline", id: timelineId },
		{ throughExports: true },
	);
	const allowed = await accessChecker(member);
	return allowed("plugin", "use", { projectId: target.projectId, timelineId });
});

/**
 * Where the PostPin Guides page sends a guide that starts on an export, or null when the user has
 * nothing to start it on: the latest export they may use it on (see START_RIGHTS).
 */
export const getGuideStart = query(v.picklist(GUIDE_IDS), async (guideId) => {
	requireUser();
	// full screen, from the dashboard: it only needs an export with markers to bring over
	if (guideId === "sync-to-nle") {
		const member = await getActiveMember();
		return member && (await exportWithMarkers(member)) ? "/dashboard" : null;
	}
	// the members settings of the active organization, for who may invite into it
	if (guideId === "invite-team") {
		const member = await getActiveMember();
		if (!member || !isOrgWide(member.role)) return null;
		const org = await prisma.organization.findUniqueOrThrow({
			where: { id: member.organizationId },
			select: { slug: true },
		});
		return `/organizations/${org.slug}/settings/members`;
	}
	// a project, timeline or export the user may give access to, the widest first; the tour opens
	// its Access dialog there (its breadcrumb's access button)
	if (guideId === "project-access") {
		const member = await getActiveMember();
		if (!member) return null;
		const allowed = await accessChecker(member);
		const latest = { orderBy: { createdAt: "desc" }, take: 50 } as const;
		const projects = await prisma.project.findMany({
			where: accessibleProjects(member),
			select: { id: true },
			...latest,
		});
		const project = projects.find((p) => allowed("grant", "create", { projectId: p.id }));
		if (project) return `/projects/${project.id}`;
		const timelines = await prisma.timeline.findMany({
			where: accessibleTimelines(member),
			select: { id: true, projectId: true },
			...latest,
		});
		const timeline = timelines.find((t) =>
			allowed("grant", "create", { projectId: t.projectId, timelineId: t.id }),
		);
		if (timeline) return `/projects/${timeline.projectId}/timelines/${timeline.id}/exports`;
		const exports = await prisma.export.findMany({
			where: accessibleExports(member),
			select: { id: true, timeline: { select: { id: true, projectId: true } } },
			...latest,
		});
		const exp = exports.find((e) =>
			allowed("grant", "create", {
				projectId: e.timeline.projectId,
				timelineId: e.timeline.id,
				exportId: e.id,
			}),
		);
		return exp ? exportHref(exp.timeline.projectId, exp.timeline.id, exp.id) : null;
	}
	if (!(guideId in START_RIGHTS)) return null;
	const [area, action] = START_RIGHTS[guideId as keyof typeof START_RIGHTS];
	const member = await getActiveMember();
	if (!member) return null;
	const allowed = await accessChecker(member);
	// rights are decided per project/timeline: look through the latest ones, not all
	const exports = await prisma.export.findMany({
		where: accessibleExports(member),
		select: { id: true, timeline: { select: { id: true, projectId: true } } },
		orderBy: { createdAt: "desc" },
		take: 50,
	});
	// with the export itself: a grant on just this export counts, like on the review page
	const exp = exports.find((e) =>
		allowed(area, action, {
			projectId: e.timeline.projectId,
			timelineId: e.timeline.id,
			exportId: e.id,
		}),
	);
	return exp ? exportHref(exp.timeline.projectId, exp.timeline.id, exp.id) : null;
});

/**
 * When the user last signed in a plugin (a device-flow session of that client, still valid), or
 * null. The install tutorials poll it: signing in is the one step of an install the web app sees.
 */
export const getPluginSignIn = query(
	v.picklist(Object.keys(DEVICE_CLIENTS) as [string, ...string[]]),
	async (clientId) => {
		const { id } = requireUser();
		const session = await prisma.session.findFirst({
			where: { userId: id, clientId, expiresAt: { gt: new Date() } },
			select: { createdAt: true },
			orderBy: { createdAt: "desc" },
		});
		return session?.createdAt.toISOString() ?? null;
	},
);

/**
 * Whether any plugin is signed in for the user (a valid session of a plugin client). Who has one
 * isn't asked the plugin question on the export list.
 */
export const getPluginConnected = query(async () => {
	const { id } = requireUser();
	const session = await prisma.session.findFirst({
		where: {
			userId: id,
			clientId: { in: Object.keys(DEVICE_CLIENTS) },
			expiresAt: { gt: new Date() },
		},
		select: { id: true },
	});
	return !!session;
});

type ActiveMember = NonNullable<Awaited<ReturnType<typeof getActiveMember>>>;

/**
 * The export the plugin tutorial (sync-to-nle) brings markers from: the latest one with markers
 * where the member may use the plugins. Deleted markers are gone for real, so they don't count.
 */
async function exportWithMarkers(member: ActiveMember) {
	const allowed = await accessChecker(member);
	const exports = await prisma.export.findMany({
		where: { ...accessibleExports(member), markers: { some: {} } },
		select: {
			id: true,
			name: true,
			timeline: { select: { id: true, name: true, project: { select: { id: true, name: true } } } },
		},
		orderBy: { createdAt: "desc" },
		take: 50,
	});
	return (
		exports.find((e) =>
			allowed("plugin", "use", { projectId: e.timeline.project.id, timelineId: e.timeline.id }),
		) ?? null
	);
}

const exportHref = (projectId: string, timelineId: string, exportId: string) =>
	`/projects/${projectId}/timelines/${timelineId}/exports/${exportId}`;

/**
 * What the plugin tutorial (sync-to-nle) needs, polled while it waits for a sync: the program of
 * the connected plugin, the export to bring markers from, and the user's latest marker sets. The
 * marker sets are the trace a sync leaves: a PULL set, or a PUSH set that also wrote markers into
 * the program (the plugin's lanes apply both directions as one push), for "to the program"; a PUSH
 * set with an added or changed marker for "to PostPin". The tutorial compares their ids with the ones from
 * when its step began, so only what happens after that counts.
 */
export const getPluginTutorial = query(async () => {
	const { id } = requireUser();
	const member = await getActiveMember();
	const [exp, sets, session] = await Promise.all([
		member ? exportWithMarkers(member) : null,
		prisma.markerSet.findMany({
			where: { createdById: id, action: { in: ["PUSH", "PULL"] } },
			select: {
				id: true,
				action: true,
				hostName: true,
				summary: true,
				exportId: true,
				timeline: { select: { id: true, projectId: true } },
			},
			orderBy: { createdAt: "desc" },
			take: 20,
		}),
		prisma.session.findFirst({
			where: {
				userId: id,
				clientId: { in: Object.keys(DEVICE_CLIENTS) },
				expiresAt: { gt: new Date() },
			},
			select: { clientId: true },
			orderBy: { createdAt: "desc" },
		}),
	]);
	// a push that only deleted or linked markers doesn't carry the marker the user just added
	const wrote = (side: MarkerSetSideSummary | undefined) => !!side && side.added + side.updated > 0;
	const pull = sets.find(
		(s) =>
			s.action === "PULL" || (s.action === "PUSH" && wrote((s.summary as MarkerSetSummary).nle)),
	);
	const push = sets.find(
		(s) => s.action === "PUSH" && wrote((s.summary as MarkerSetSummary).postpin),
	);
	// The latest sync says which program the user works in; before the first one, the latest sign-in
	const program =
		programByHost(sets[0]?.hostName)?.hostName ?? programByClient(session?.clientId)?.hostName;
	return {
		/** a plugin is signed in (a valid session of a plugin client) */
		connected: !!session,
		/** hostName of plugin-programs.ts, null when nothing says which program */
		program: program ?? null,
		export: exp
			? {
					project: exp.timeline.project.name,
					timeline: exp.timeline.name,
					name: exp.name,
					href: exportHref(exp.timeline.project.id, exp.timeline.id, exp.id),
				}
			: null,
		pullId: pull?.id ?? null,
		push: push
			? {
					id: push.id,
					href: push.exportId
						? exportHref(push.timeline.projectId, push.timeline.id, push.exportId)
						: null,
				}
			: null,
	};
});

/**
 * Whether a guide can run for the user right now; guides not listed always can. Their guide
 * buttons only show when it can: navigation walks into a real export, so it needs one.
 */
/**
 * What the user may do in an organization (the active one), for which guides they get (rule 17,
 * `roleCanDo`). By organization id, so switching organizations asks again. Without one, or before
 * joining any: everything, the first organization they create is theirs.
 */
export const getGuideAbilities = query(
	v.nullable(v.string()),
	async (organizationId): Promise<GuideAbilities> => {
		const user = requireUser();
		const member = organizationId
			? await prisma.member.findFirst({
					where: { organizationId, userId: user.id },
					include: { memberGrants: { select: { role: true, exportId: true } } },
				})
			: null;
		if (!member) {
			const none = (await prisma.member.count({ where: { userId: user.id } })) === 0;
			return { role: null, canCreateProjects: none, usesPlugins: none, leavesMarkers: none };
		}
		return {
			role: member.role,
			canCreateProjects: isOrgWide(member.role) || member.canCreateProjects,
			// In this organization: the plugins show nothing of one where the user only reviews, even
			// when they may sign in for another (the sign-in itself is for the account)
			usesPlugins: mayUsePluginsIn(
				member,
				member.memberGrants.filter((g) => !g.exportId).map((g) => g.role),
			),
			// Who only watches everywhere has no export for the guides that add markers
			leavesMarkers: mayLeaveMarkersIn(
				member,
				member.memberGrants.map((g) => g.role),
			),
		};
	},
);

export const getGuideAvailability = query(async () => {
	requireUser();
	const member = await getActiveMember();
	const [anExport, withMarkers] = member
		? await Promise.all([
				prisma.export.findFirst({ where: accessibleExports(member), select: { id: true } }),
				exportWithMarkers(member),
			])
		: [null, null];
	return { navigation: !!anExport, "sync-to-nle": !!withMarkers } as Partial<
		Record<GuideId, boolean>
	>;
});
