import { beforeEach, describe, expect, it } from "vitest";
import { getDataMigrations } from "../../../../../src/routes/(root)/admin/data-migrations.remote.ts";
import { prisma } from "../../../../helpers/db.ts";
import { expectStatus } from "../../../../helpers/expect.ts";
import { signIn } from "../../../../helpers/request-event.ts";

type User = Awaited<ReturnType<typeof prisma.user.create>>;
let admin: User;

beforeEach(async () => {
	// ADMIN_EMAILS in the test env lists admin@test.local
	admin = await prisma.user.create({
		data: { name: "Admin", email: "admin@test.local", emailVerified: true },
	});
});

describe("getDataMigrations", () => {
	it("404s for anyone but a system admin", async () => {
		signIn({ id: "u", name: "U", email: "someone@test.local", emailVerified: true } as User);
		await expectStatus(getDataMigrations(), 404);
	});

	it("lists them newest first, with their state", async () => {
		await prisma.dataMigration.createMany({
			data: [
				{
					name: "a-done",
					startedAt: new Date("2026-11-01T10:00:00Z"),
					finishedAt: new Date("2026-11-01T10:05:00Z"),
				},
				{ name: "b-failed", startedAt: new Date("2026-11-02T10:00:00Z"), error: "Error: boom" },
				{ name: "c-running", startedAt: new Date("2026-11-03T10:00:00Z") },
			],
		});
		signIn(admin);

		const migrations = await getDataMigrations();
		expect(migrations.map((m) => [m.name, m.state])).toEqual([
			["c-running", "running"],
			["b-failed", "failed"],
			["a-done", "done"],
		]);
		expect(migrations[1]!.error).toBe("Error: boom");
	});

	it("is empty before the worker ran any", async () => {
		signIn(admin);
		expect(await getDataMigrations()).toEqual([]);
	});
});
