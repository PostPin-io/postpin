import { prisma } from "#lib/server/database.ts";
import { DEFAULT_CATEGORIES } from "@postpin-io/shared/logic/category-presets";
import {
	Body,
	Controller,
	Get,
	Path,
	Post,
	Response,
	Request,
	Route,
	Security,
} from "@tsoa/runtime";
import { HttpError, PluginRoleError } from "../HttpError.ts";
import type { Request as HapiRequest } from "@hapi/hapi";
import { apiAuthorize } from "../access.ts";
import { accessibleProjects, accessibleTimelines } from "#lib/server/org-access.ts";
import { isOrgWide } from "#lib/roles.ts";
import { pluginMemberships } from "#lib/server/plugin-access.ts";
import { GrantRole } from "@postpin-io/shared/db/enums";
import {
	byActivity,
	projectActivity,
	timelineActivity,
	withActivity,
} from "#lib/server/activity.ts";

interface Project {
	id: string;
	name: string;
	createdAt: Date;
	/** The last change to the project or anything in it: timelines, exports, markers, categories */
	updatedAt: Date;
	nleProjectId: string | null;
}

interface Timeline {
	id: string;
	name: string;
	createdAt: Date;
	/** The last change to the timeline or anything in it: exports, markers */
	updatedAt: Date;
	nleTimelineId: string | null;
}

interface ProjectWithTimelines extends Project {
	timelines: Timeline[];
}

interface ProjectWithOrg extends Project {
	organization: {
		id: string;
		name: string;
	};
}

@Security("session")
@Route("v1/projects")
export class ProjectController extends Controller {
	@Get("")
	@Response(403, "Only reviews everywhere: the plugins need Editor or Manager access")
	public async getProjects(@Request() request: HapiRequest): Promise<ProjectWithOrg[]> {
		const user = request.app.locals.user!;
		if (user.memberships.length === 0) return [];
		// Only organizations where the user may use the plugin; who only reviews learns why
		const memberships = await pluginMemberships(user.id);
		if (memberships.length === 0) throw new PluginRoleError();
		const projects = await prisma.project.findMany({
			where: { OR: memberships.map(accessibleProjects) },
			select: {
				id: true,
				name: true,
				createdAt: true,
				updatedAt: true,
				nleProjectId: true,
				organization: { select: { id: true, name: true } },
			},
		});
		const activity = await projectActivity(projects, {
			OR: memberships.map(accessibleTimelines),
		});
		return withActivity(projects, activity).sort(byActivity);
	}

	@Get("{projectId}")
	@Response(404, "Project not found")
	public async getProject(@Path() projectId: string): Promise<ProjectWithTimelines> {
		const { member } = await apiAuthorize("project", "read", { type: "project", id: projectId });

		const project = await prisma.project.findUnique({
			where: { id: projectId },
			select: {
				id: true,
				name: true,
				createdAt: true,
				updatedAt: true,
				nleProjectId: true,
				timelines: {
					where: accessibleTimelines(member),
					select: {
						id: true,
						name: true,
						createdAt: true,
						updatedAt: true,
						nleTimelineId: true,
					},
				},
			},
		});
		if (!project) {
			throw new HttpError(404, "Project not found");
		}
		const [byProject, byTimeline] = await Promise.all([
			projectActivity([project], accessibleTimelines(member)),
			timelineActivity(project.timelines),
		]);
		return {
			...project,
			updatedAt: byProject.get(project.id) ?? project.updatedAt,
			timelines: withActivity(project.timelines, byTimeline).sort(byActivity),
		};
	}

	/** Creates a project in the given organization, or in the active one if none is given. */
	@Post("")
	@Response(400, "No active organization")
	public async createProject(
		@Request() request: HapiRequest,
		@Body() body: { name: string; organizationId?: string },
	): Promise<ProjectWithOrg> {
		const name = body.name.trim();
		if (name.length < 1 || name.length > 100) {
			throw new HttpError(400, "Name must be 1-100 characters");
		}
		const organizationId = body.organizationId ?? request.app.locals.session?.activeOrganizationId;
		if (!organizationId) throw new HttpError(400, "No active organization");

		const { user, member } = await apiAuthorize("project", "create", {
			type: "organization",
			id: organizationId,
		});

		return prisma.project.create({
			data: {
				name,
				creatorId: user.id,
				organizationId: member.organizationId,
				...(!isOrgWide(member.role) && {
					// Who creates a project manages it
					memberGrants: {
						create: { memberId: member.id, createdById: user.id, role: GrantRole.MANAGER },
					},
				}),
				categories: {
					create: DEFAULT_CATEGORIES.map((c) => ({ ...c, createdById: user.id })),
				},
			},
			select: {
				id: true,
				name: true,
				createdAt: true,
				updatedAt: true,
				nleProjectId: true,
				organization: { select: { id: true, name: true } },
			},
		});
	}
}
