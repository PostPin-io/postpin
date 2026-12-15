import { beforeEach, describe, expect, it } from "vitest";
import { userHue } from "#lib/user-color.ts";
import { GrantRole, OrgRole } from "@postpin-io/shared/db/enums";
import { Persona } from "../../../../../helpers/persona.ts";
import {
	createMarker,
	createResponse,
	deleteMarker,
	deleteResponse,
	getMarkers,
	getResponses,
	pasteMarkers,
	setMarkersResolved,
	setMarkersShared,
	undoMarkers,
	updateMarker,
} from "#lib/components/review/markers/markers.remote.ts";
import { createShareGuest } from "#lib/server/share-guests.ts";
import { signInAs } from "../../../../../helpers/content-world.ts";
import { fakeCookies } from "../../../../../helpers/cookies.ts";
import { prisma } from "../../../../../helpers/db.ts";
import { expectStatus } from "../../../../../helpers/expect.ts";
import * as f from "../../../../../helpers/factories.ts";
import { signIn, signOut, useCookies } from "../../../../../helpers/request-event.ts";

const { MEMBER, REVIEWER } = Persona;

/**
 * The team shows markers to the guests of the export's share links, and talks with them in the
 * markers' responses. Anna and Ben are guests of the same link, each in their own browser.
 */
async function world() {
	const org = await f.createOrg();
	const project = await f.createProject(org);
	const tl = await f.createTimeline(project);
	const range = { startFrameIndex: 1000, durationFrameCount: 500 };
	const exp = await f.createExport(tl, { snapshot: range });
	const otherExp = await f.createExport(tl, { snapshot: range });
	const owner = await f.createMember(org, OrgRole.OWNER);
	const category = await f.createCategory(project, { createdBy: owner.user });
	const link = await f.createShareLink(exp, { creator: owner.user });
	const anna = fakeCookies().cookies;
	const ben = fakeCookies().cookies;
	const annaGuest = await createShareGuest(anna, link, "Anna");
	const benGuest = await createShareGuest(ben, link, "Ben");
	return { org, project, tl, exp, otherExp, owner, category, link, anna, ben, annaGuest, benGuest };
}

let w: Awaited<ReturnType<typeof world>>;
/** A team marker, made by the owner */
let team: string;

beforeEach(async () => {
	w = await world();
	team = (await f.createMarker(w.exp, w.category, { author: w.owner.user, frame: 1100 })).id;
	signIn(w.owner.user, w.org.id);
});

const asOwner = () => signIn(w.owner.user, w.org.id);
const asGuest = (jar: typeof w.anna) => {
	signOut();
	useCookies(jar);
};
const key = () => ({ exportId: w.exp.id, shareToken: w.link.token });
const share = (ids: string[], shared = true) =>
	setMarkersShared({ exportId: w.exp.id, ids, shared });
const find = (id: string) => prisma.marker.findUniqueOrThrow({ where: { id } });
const guestMarker = async (jar = w.anna) => {
	asGuest(jar);
	const m = await createMarker({
		exportId: w.exp.id,
		name: "Too dark",
		description: "",
		frame: 1200,
		shareToken: w.link.token,
	});
	asOwner();
	return m.id;
};
const guestReply = (markerId: string, content = "Still too dark") =>
	createResponse({ markerId, content, shareToken: w.link.token });

// ─── Sharing ────────────────────────────────────────────────────────────────

describe("setMarkersShared", () => {
	it("shares and stops sharing, one undo step each", async () => {
		expect(await share([team])).toEqual({ count: 1 });
		expect((await find(team)).shared).toBe(true);
		expect(await share([team])).toEqual({ count: 0 });

		expect(await share([team], false)).toEqual({ count: 1 });
		expect((await find(team)).shared).toBe(false);
		const steps = await prisma.markerUndoStep.findMany({ orderBy: { createdAt: "asc" } });
		expect(steps.map((s) => s.action)).toEqual(["SHARE", "UNSHARE"]);
	});

	it("⌘Z takes the sharing back", async () => {
		await share([team]);
		expect(await undoMarkers({})).toMatchObject({
			status: "done",
			label: "Share marker with guests",
		});
		expect((await find(team)).shared).toBe(false);
	});

	it("a member shares everyone's markers", async () => {
		await signInAs(w.org, MEMBER, [{ projectId: w.project.id }]);
		expect(await share([team])).toEqual({ count: 1 });
	});

	it("a reviewer shares none, not even their own", async () => {
		const me = await signInAs(w.org, REVIEWER, [{ projectId: w.project.id }]);
		const mine = await f.createMarker(w.exp, w.category, { author: me.user, frame: 1150 });
		await expectStatus(share([mine.id]), 403);
		expect((await find(mine.id)).shared).toBe(false);

		const listed = (await getMarkers(w.exp.id)).find((m) => m.id === mine.id)!;
		expect(listed).toMatchObject({ canShare: false, canRespondToGuests: false, canUpdate: true });
	});

	it("tells the panel which markers guests see", async () => {
		const anna = await guestMarker();
		await share([team]);
		const visible = Object.fromEntries(
			(await getMarkers(w.exp.id)).map((m) => [m.id, [m.shared, m.guestVisible, m.canShare]]),
		);
		expect(visible).toEqual({ [team]: [true, true, true], [anna]: [false, true, true] });
	});

	it("guests can't share", async () => {
		asGuest(w.anna);
		await expectStatus(share([team]), 401);
	});
});

// ─── What guests see ────────────────────────────────────────────────────────

describe("guests and shared markers", () => {
	let bens: string;

	beforeEach(async () => {
		bens = await guestMarker(w.ben);
	});

	it("see the shared ones next to their own, read-only, without the team's ids", async () => {
		const own = await guestMarker();
		await share([team]);
		asGuest(w.anna);

		const list = await getMarkers(key());
		expect(list.map((m) => m.id)).toEqual([own, team]);
		const shared = list.find((m) => m.id === team)!;
		expect(shared).toMatchObject({
			isOwn: false,
			canUpdate: false,
			canDelete: false,
			canResolve: false,
			canShare: false,
			authorId: null,
			// Their color, not their id
			author: { id: "", name: w.owner.user.name, image: null, hue: userHue(w.owner.user.id) },
			guest: null,
		});
		expect(list.find((m) => m.id === own)).toMatchObject({ isOwn: true, canUpdate: true });
	});

	it("see another guest's marker once it's shared, with the guest's name", async () => {
		asGuest(w.anna);
		expect((await getMarkers(key())).map((m) => m.id)).not.toContain(bens);

		asOwner();
		await share([bens]);
		asGuest(w.anna);
		const listed = (await getMarkers(key())).find((m) => m.id === bens)!;
		expect(listed).toMatchObject({ guest: { name: "Ben" }, guestId: null, isOwn: false });
	});

	it("can't change a shared marker", async () => {
		await share([team]);
		asGuest(w.anna);
		const base = { name: "x", description: "", categoryId: "", frame: 1100 };
		await expectStatus(updateMarker({ ...base, id: team, shareToken: w.link.token }), 404);
		await expectStatus(deleteMarker({ id: team, shareToken: w.link.token }), 404);
		await expectStatus(
			setMarkersResolved({
				exportId: w.exp.id,
				ids: [team],
				resolved: true,
				shareToken: w.link.token,
			}),
			404,
		);
	});

	it("a screening's guests don't see shared markers", async () => {
		await share([team]);
		await prisma.shareLink.update({ where: { id: w.link.id }, data: { kind: "SCREENING" } });
		asGuest(w.anna);
		expect((await getMarkers(key())).map((m) => m.id)).not.toContain(team);
		await expectStatus(guestReply(team), 404);
	});

	it("the guests of another export's link don't see them", async () => {
		await share([team]);
		const otherLink = await f.createShareLink(w.otherExp, { creator: w.owner.user });
		const carl = fakeCookies().cookies;
		await createShareGuest(carl, otherLink, "Carl");
		asGuest(carl);
		await expectStatus(
			createResponse({ markerId: team, content: "x", shareToken: otherLink.token }),
			404,
		);
		expect(await getMarkers({ exportId: w.otherExp.id, shareToken: otherLink.token })).toEqual([]);
	});
});

// ─── Responses ──────────────────────────────────────────────────────────────

describe("team responses", () => {
	it("on a marker guests see: a reply to them, or an internal note", async () => {
		await share([team]);
		await createResponse({ markerId: team, content: "Is this better?", visibleToGuests: true });
		await createResponse({ markerId: team, content: "Client always wants that" });

		asGuest(w.anna);
		const [listed] = (await getMarkers(key())).filter((m) => m.id === team);
		expect(listed!.responses.map((r) => r.content)).toEqual(["Is this better?"]);
		const responses = await getResponses({ markerId: team, shareToken: w.link.token });
		expect(responses).toEqual([
			expect.objectContaining({
				content: "Is this better?",
				authorId: null,
				// Their color, not their id
				author: { id: "", name: w.owner.user.name, image: null, hue: userHue(w.owner.user.id) },
			}),
		]);
	});

	it("on a guest's own marker: that guest reads the reply", async () => {
		const anna = await guestMarker();
		await createResponse({ markerId: anna, content: "Brighter now", visibleToGuests: true });
		asGuest(w.anna);
		const responses = await getResponses({ markerId: anna, shareToken: w.link.token });
		expect(responses.map((r) => r.content)).toEqual(["Brighter now"]);
	});

	it("on a marker guests don't see: always an internal note", async () => {
		const r = await createResponse({ markerId: team, content: "x", visibleToGuests: true });
		expect(r.visibleToGuests).toBe(false);
	});

	it("notes written before sharing stay internal", async () => {
		await createResponse({ markerId: team, content: "internal" });
		await share([team]);
		asGuest(w.anna);
		expect(await getResponses({ markerId: team, shareToken: w.link.token })).toEqual([]);
	});

	it("a reviewer writes internal notes only", async () => {
		await share([team]);
		await signInAs(w.org, REVIEWER, [{ projectId: w.project.id }]);
		await expectStatus(
			createResponse({ markerId: team, content: "to the client", visibleToGuests: true }),
			403,
		);
		expect((await createResponse({ markerId: team, content: "note" })).visibleToGuests).toBe(false);
	});

	it("the team reads guest replies with the guest's name", async () => {
		await share([team]);
		asGuest(w.anna);
		await guestReply(team);
		asOwner();
		expect(await getResponses(team)).toEqual([
			expect.objectContaining({
				content: "Still too dark",
				authorId: null,
				guestId: w.annaGuest.id,
				guest: { name: "Anna" },
				visibleToGuests: true,
			}),
		]);
	});
});

describe("guest responses", () => {
	it("on their own marker and on shared ones, always visible", async () => {
		const own = await guestMarker();
		await share([team]);
		asGuest(w.anna);

		expect(await guestReply(own)).toMatchObject({ guestId: w.annaGuest.id, visibleToGuests: true });
		expect(await guestReply(team)).toMatchObject({ authorId: null, visibleToGuests: true });
	});

	it("404 on a marker they don't see", async () => {
		const bens = await guestMarker(w.ben);
		asGuest(w.anna);
		await expectStatus(guestReply(team), 404);
		await expectStatus(guestReply(bens), 404);
		await expectStatus(getResponses({ markerId: team, shareToken: w.link.token }), 404);
	});

	it("other guests read them on shared markers", async () => {
		await share([team]);
		asGuest(w.anna);
		await guestReply(team);
		asGuest(w.ben);
		const responses = await getResponses({ markerId: team, shareToken: w.link.token });
		expect(responses).toEqual([
			expect.objectContaining({
				content: "Still too dark",
				guest: { name: "Anna" },
				guestId: null,
			}),
		]);
	});

	it("unsharing hides the marker and its conversation again", async () => {
		await share([team]);
		asGuest(w.anna);
		await guestReply(team);
		asOwner();
		await share([team], false);
		asGuest(w.anna);
		expect((await getMarkers(key())).map((m) => m.id)).not.toContain(team);
		await expectStatus(getResponses({ markerId: team, shareToken: w.link.token }), 404);
	});

	it("reopen a closed shared marker, without a step in the guest's history", async () => {
		await share([team]);
		await setMarkersResolved({ exportId: w.exp.id, ids: [team], resolved: true });
		asGuest(w.anna);
		await guestReply(team);

		expect(await find(team)).toMatchObject({ resolvedAt: null, resolvedById: null });
		expect(await prisma.markerUndoStep.count({ where: { guestId: w.annaGuest.id } })).toBe(0);
	});

	it("a note on their own marker they closed themselves leaves it closed", async () => {
		const own = await guestMarker();
		asGuest(w.anna);
		await setMarkersResolved({
			exportId: w.exp.id,
			ids: [own],
			resolved: true,
			shareToken: w.link.token,
		});
		await guestReply(own, "fixed in v3");
		expect((await find(own)).resolvedAt).not.toBeNull();
	});

	it("deleting the guest keeps their responses, without the author", async () => {
		await share([team]);
		asGuest(w.anna);
		await guestReply(team);
		await prisma.shareGuest.delete({ where: { id: w.annaGuest.id } });
		expect(await prisma.response.findFirstOrThrow({ where: { markerId: team } })).toMatchObject({
			guestId: null,
			visibleToGuests: true,
		});
	});
});

// ─── Copies, moves and undo ─────────────────────────────────────────────────

describe("sharing and paste", () => {
	const paste = (mode: "copy" | "cut", targetExportId: string) =>
		pasteMarkers({
			sourceExportId: w.exp.id,
			markerIds: [team],
			targetExportId,
			anchorFrame: 1000,
			fallbackCategoryId: w.category.id,
			mode,
		});

	beforeEach(async () => {
		await share([team]);
		await createResponse({ markerId: team, content: "Better?", visibleToGuests: true });
	});

	it("a copy isn't shared; within the export its responses keep who sees them", async () => {
		await paste("copy", w.exp.id);
		const copy = await prisma.marker.findFirstOrThrow({
			where: { exportId: w.exp.id, id: { not: team } },
			include: { responses: true },
		});
		expect(copy.shared).toBe(false);
		expect(copy.responses).toEqual([expect.objectContaining({ visibleToGuests: true })]);
	});

	it("a copy into another export keeps the conversation internal, guests' replies too", async () => {
		asGuest(w.anna);
		await guestReply(team);
		asOwner();
		await paste("copy", w.otherExp.id);
		const copy = await prisma.marker.findFirstOrThrow({
			where: { exportId: w.otherExp.id },
			include: { responses: { orderBy: { createdAt: "asc" } } },
		});
		expect(copy.responses).toEqual([
			expect.objectContaining({ content: "Better?", visibleToGuests: false }),
			expect.objectContaining({ guestId: w.annaGuest.id, visibleToGuests: false }),
		]);
	});

	it("a cut into another export stops sharing it; within the export it stays shared", async () => {
		await paste("cut", w.exp.id);
		expect((await find(team)).shared).toBe(true);
		await paste("cut", w.otherExp.id);
		expect(await find(team)).toMatchObject({ exportId: w.otherExp.id, shared: false });
		expect(await prisma.response.findFirstOrThrow({ where: { markerId: team } })).toMatchObject({
			visibleToGuests: false,
		});
	});

	it("undoing a cut into another export shows the conversation to the guests again", async () => {
		await paste("cut", w.otherExp.id);
		await undoMarkers({});
		expect(await find(team)).toMatchObject({ exportId: w.exp.id, shared: true });
		expect(await prisma.response.findFirstOrThrow({ where: { markerId: team } })).toMatchObject({
			visibleToGuests: true,
		});
	});

	it("a guest's marker cut into another export no longer counts as read by its guest", async () => {
		const anna = await guestMarker();
		await pasteMarkers({
			sourceExportId: w.exp.id,
			markerIds: [anna],
			targetExportId: w.otherExp.id,
			anchorFrame: 1000,
			fallbackCategoryId: w.category.id,
			mode: "cut",
		});
		const moved = (await getMarkers(w.otherExp.id)).find((m) => m.id === anna);
		expect(moved).toMatchObject({ guestId: w.annaGuest.id, guestVisible: false });
		const r = await createResponse({ markerId: anna, content: "x", visibleToGuests: true });
		expect(r.visibleToGuests).toBe(false);
	});

	it("undoing a delete brings it back shared, with the guests' responses", async () => {
		asGuest(w.anna);
		await guestReply(team);
		asOwner();
		await deleteMarker(team);
		await undoMarkers({});

		const back = await prisma.marker.findUniqueOrThrow({
			where: { id: team },
			include: { responses: { orderBy: { createdAt: "asc" } } },
		});
		expect(back.shared).toBe(true);
		expect(back.responses).toEqual([
			expect.objectContaining({ content: "Better?", visibleToGuests: true, guestId: null }),
			expect.objectContaining({ guestId: w.annaGuest.id, visibleToGuests: true }),
		]);
	});
});

// ─── Deleting responses ─────────────────────────────────────────────────────

describe("deleteResponse", () => {
	beforeEach(() => share([team]));

	it("the team deletes their own responses, a reply to the guests too", async () => {
		const r = await createResponse({ markerId: team, content: "Oops", visibleToGuests: true });
		expect(await getResponses(team)).toEqual([expect.objectContaining({ canDelete: true })]);
		await deleteResponse({ id: r.id });
		expect(await prisma.response.count({ where: { markerId: team } })).toBe(0);
	});

	it("also after their access was lowered to Viewer: what they wrote stays theirs to take back", async () => {
		const m = await signInAs(w.org, REVIEWER, [{ projectId: w.project.id }]);
		const r = await createResponse({ markerId: team, content: "Wrong marker" });
		await prisma.memberGrant.updateMany({
			where: { memberId: m.id },
			data: { role: GrantRole.VIEWER },
		});
		expect(await getResponses(team)).toEqual([expect.objectContaining({ canDelete: true })]);
		await deleteResponse({ id: r.id });
		expect(await prisma.response.count({ where: { markerId: team } })).toBe(0);
	});

	it("not someone else's", async () => {
		const r = await createResponse({ markerId: team, content: "mine" });
		await signInAs(w.org, MEMBER, [{ projectId: w.project.id }]);
		expect(await getResponses(team)).toEqual([expect.objectContaining({ canDelete: false })]);
		await expectStatus(deleteResponse({ id: r.id }), 403);
	});

	it("guests delete only their own, others' look like none", async () => {
		const teamReply = await createResponse({
			markerId: team,
			content: "hi",
			visibleToGuests: true,
		});
		asGuest(w.anna);
		const annas = await guestReply(team);
		const listed = await getResponses({ markerId: team, shareToken: w.link.token });
		expect(listed.map((r) => r.canDelete)).toEqual([false, true]);
		await expectStatus(deleteResponse({ id: teamReply.id, shareToken: w.link.token }), 404);

		asGuest(w.ben);
		await expectStatus(deleteResponse({ id: annas.id, shareToken: w.link.token }), 404);

		asGuest(w.anna);
		await deleteResponse({ id: annas.id, shareToken: w.link.token });
		expect(await prisma.response.findUnique({ where: { id: annas.id } })).toBeNull();
	});
});
