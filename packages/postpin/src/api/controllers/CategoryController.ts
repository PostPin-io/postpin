import { prisma } from "#lib/server/database.ts";
import { Body, Controller, Get, Path, Put, Response, Route, Security } from "@tsoa/runtime";
import { HttpError } from "../HttpError.ts";
import { Prisma, type Category } from "@postpin-io/shared/db";
import { apiAuthorize } from "../access.ts";
import { notifyCategories } from "#lib/server/live.ts";
import {
	isReservedCategoryName,
	RESERVED_CATEGORY_NAME,
} from "@postpin-io/shared/logic/marker-categories";

@Security("session")
@Route("v1/projects/{projectId}/categories")
export class CategoryController extends Controller {
	@Get("")
	public async getCategories(@Path() projectId: string): Promise<Category[]> {
		await apiAuthorize("category", "read", { type: "project", id: projectId });
		return prisma.category.findMany({
			where: {
				projectId,
			},
		});
	}

	@Put("")
	@Response(404, "Project not found")
	@Response(409, "Category name already exists")
	public async createCategory(
		@Path() projectId: string,
		@Body() body: CategoryCreateParams,
	): Promise<Category> {
		const { user } = await apiAuthorize("category", "create", { type: "project", id: projectId });

		const colorRegex = /^#[0-9A-F]{6}$/i;

		if (!colorRegex.test(body.color)) {
			throw new HttpError(400, "Invalid color format");
		}
		// "#Done" closes markers in the NLE, a category of that name would close all of its markers
		if (isReservedCategoryName(body.name)) {
			throw new HttpError(400, `"${RESERVED_CATEGORY_NAME}" can't be a category name`);
		}

		try {
			const category = await prisma.category.create({
				data: {
					projectId,
					name: body.name,
					color: body.color.toUpperCase(),
					createdById: user.id,
				},
			});
			void notifyCategories(projectId);
			return category;
		} catch (err) {
			if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
				throw new HttpError(409, `Category "${body.name}" already exists`);
			}
			throw err;
		}
	}
}

type CategoryCreateParams = {
	name: string;
	color: string;
};
