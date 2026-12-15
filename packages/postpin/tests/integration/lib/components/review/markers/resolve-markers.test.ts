import { beforeEach, describe, expect, it } from "vitest";
import { Persona } from "../../../../../helpers/persona.ts";
import {
	createMarker,
	createResponse,
	getMarkers,
	pasteMarkers,
	redoMarkers,
	setMarkersResolved,
	undoMarkers,
} from "#lib/components/review/markers/markers.remote.ts";
import { createShareGuest } from "#lib/server/share-guests.ts";
import { contentWorld, signInAs, type ContentWorld } from "../../../../../helpers/content-world.ts";
import { fakeCookies } from "../../../../../helpers/cookies.ts";
import { prisma } from "../../../../../helpers/db.ts";
import { expectStatus } from "../../../../../helpers/expect.ts";
import * as f from "../../../../../helpers/factories.ts";
import { signIn, useCookies } from "../../../../../helpers/request-event.ts";

const { MEMBER, REVIEWER } = Persona;

let w: ContentWorld;

beforeEach(async () => {
	w = await contentWorld();
});

const tl1Grant = () => ({ timelineId: w.tl1.id });
const find = (id: string) => prisma.marker.findUniqueOrThrow({ where: { id } });
const close = (ids: string[], resolved = true, shareToken?: string) =>
	setMarkersResolved({ exportId: w.exp1.id, ids, resolved, shareToken });

describe("closing markers", () => {
	it("closes and reopens, remembering who closed it", async () => {
		const m = await f.createMarker(w.exp1, w.catA);
		signIn(w.owner.user, w.org.id);

		expect(await close([m.id])).toEqual({ count: 1 });
		const closed = await find(m.id);
		expect(closed.resolvedAt).toBeInstanceOf(Date);
		expect(closed.resolvedById).toBe(w.owner.user.id);

		expect(await close([m.id], false)).toEqual({ count: 1 });
		expect(await find(m.id)).toMatchObject({ resolvedAt: null, resolvedById: null });
	});

	it("leaves markers already closed as they were", async () => {
		const m = await f.createMarker(w.exp1, w.catA);
		const at = new Date("2026-01-01T00:00:00Z");
		await prisma.marker.update({
			where: { id: m.id },
			data: { resolvedAt: at, resolvedById: w.owner.user.id },
		});
		await signInAs(w.org, MEMBER, [tl1Grant()]);

		expect(await close([m.id])).toEqual({ count: 0 });
		expect(await find(m.id)).toMatchObject({ resolvedAt: at, resolvedById: w.owner.user.id });
		expect(await prisma.markerUndoStep.count()).toBe(0);
	});

	it("tells the panel who may close which marker", async () => {
		const me = await signInAs(w.org, REVIEWER, [tl1Grant()]);
		const mine = await f.createMarker(w.exp1, w.catA, { author: me.user });
		const theirs = await f.createMarker(w.exp1, w.catA, { author: w.owner.user });
		const markers = await getMarkers(w.exp1.id);
		const canResolve = Object.fromEntries(markers.map((m) => [m.id, m.canResolve]));
		expect(canResolve).toEqual({ [mine.id]: true, [theirs.id]: false });
	});

	it("a reviewer closes their own markers only", async () => {
		const me = await signInAs(w.org, REVIEWER, [tl1Grant()]);
		const mine = await f.createMarker(w.exp1, w.catA, { author: me.user });
		const theirs = await f.createMarker(w.exp1, w.catA, { author: w.owner.user });

		expect(await close([mine.id])).toEqual({ count: 1 });
		await expectStatus(close([theirs.id]), 403);
		expect((await find(theirs.id)).resolvedAt).toBeNull();
	});

	it("a member closes everyone's markers", async () => {
		await signInAs(w.org, MEMBER, [tl1Grant()]);
		const theirs = await f.createMarker(w.exp1, w.catA, { author: w.owner.user });
		expect(await close([theirs.id])).toEqual({ count: 1 });
	});

	it("404 for markers of another export", async () => {
		const other = await f.createMarker(w.exp1b, w.catA);
		signIn(w.owner.user, w.org.id);
		await expectStatus(close([other.id]), 404);
	});

	it("undo opens it again, redo closes it", async () => {
		const m = await f.createMarker(w.exp1, w.catA);
		signIn(w.owner.user, w.org.id);
		await close([m.id]);

		expect(await undoMarkers({})).toMatchObject({ status: "done", label: "Close marker" });
		expect((await find(m.id)).resolvedAt).toBeNull();
		expect(await redoMarkers({})).toMatchObject({ status: "done" });
		expect(await find(m.id)).toMatchObject({ resolvedById: w.owner.user.id });
	});

	it("a reviewer may undo closing their own marker", async () => {
		const me = await signInAs(w.org, REVIEWER, [tl1Grant()]);
		const mine = await f.createMarker(w.exp1, w.catA, { author: me.user });
		await close([mine.id]);
		expect(await undoMarkers({})).toMatchObject({ status: "done" });
		expect((await find(mine.id)).resolvedAt).toBeNull();
	});

	it("someone else's response opens a closed marker again, undoably", async () => {
		const m = await f.createMarker(w.exp1, w.catA);
		signIn(w.owner.user, w.org.id);
		await close([m.id]);

		await signInAs(w.org, MEMBER, [tl1Grant()]);
		await createResponse({ markerId: m.id, content: "Not quite yet" });
		expect(await find(m.id)).toMatchObject({ resolvedAt: null, resolvedById: null });

		// Undo closes it again and keeps the response
		expect(await undoMarkers({})).toMatchObject({ status: "done", label: "Reopen marker" });
		expect(await find(m.id)).toMatchObject({ resolvedById: w.owner.user.id });
		expect(await prisma.response.count({ where: { markerId: m.id } })).toBe(1);
	});

	it("a note from the one who closed it keeps it closed", async () => {
		const m = await f.createMarker(w.exp1, w.catA);
		signIn(w.owner.user, w.org.id);
		await close([m.id]);

		await createResponse({ markerId: m.id, content: "Fixed in v3" });
		expect(await find(m.id)).toMatchObject({ resolvedById: w.owner.user.id });
	});

	it("a reviewer's response doesn't reopen a marker they may not close", async () => {
		const m = await f.createMarker(w.exp1, w.catA, { author: w.owner.user });
		signIn(w.owner.user, w.org.id);
		await close([m.id]);

		await signInAs(w.org, REVIEWER, [tl1Grant()]);
		await createResponse({ markerId: m.id, content: "Looks good" });
		expect(await find(m.id)).toMatchObject({ resolvedById: w.owner.user.id });
	});

	it("a reviewer's response reopens their own marker", async () => {
		const me = await signInAs(w.org, REVIEWER, [tl1Grant()]);
		const m = await f.createMarker(w.exp1, w.catA, { author: me.user });
		signIn(w.owner.user, w.org.id);
		await close([m.id]);

		signIn(me.user, w.org.id);
		await createResponse({ markerId: m.id, content: "Not yet" });
		expect((await find(m.id)).resolvedAt).toBeNull();
	});

	it("a copy into the next version stays closed", async () => {
		const m = await f.createMarker(w.exp1, w.catA, { frame: 10 });
		signIn(w.owner.user, w.org.id);
		await close([m.id]);

		await pasteMarkers({
			sourceExportId: w.exp1.id,
			targetExportId: w.exp1b.id,
			markerIds: [m.id],
			anchorFrame: 10,
			fallbackCategoryId: w.catA.id,
			mode: "copy",
		});
		const [copy] = await prisma.marker.findMany({ where: { exportId: w.exp1b.id } });
		expect(copy).toMatchObject({ resolvedById: w.owner.user.id });
		expect(copy!.resolvedAt).toBeInstanceOf(Date);
	});
});

describe("guests", () => {
	async function guestWorld() {
		const link = await f.createShareLink(w.exp1, { creator: w.owner.user });
		const jar = fakeCookies().cookies;
		const guest = await createShareGuest(jar, link, "Anna");
		useCookies(jar);
		return { guest, shareToken: link.token };
	}

	it("close their own markers, as themselves", async () => {
		const { guest, shareToken } = await guestWorld();
		const m = await createMarker({
			exportId: w.exp1.id,
			name: "",
			description: "",
			frame: 10,
			shareToken,
		});

		expect(await close([m.id], true, shareToken)).toEqual({ count: 1 });
		expect(await find(m.id)).toMatchObject({ resolvedByGuestId: guest.id, resolvedById: null });
		expect(await undoMarkers({ shareToken })).toMatchObject({ status: "done" });
		expect((await find(m.id)).resolvedAt).toBeNull();
	});

	it("see that the team closed their marker, not who", async () => {
		const { shareToken } = await guestWorld();
		const m = await createMarker({
			exportId: w.exp1.id,
			name: "",
			description: "",
			frame: 10,
			shareToken,
		});
		await prisma.marker.update({
			where: { id: m.id },
			data: { resolvedAt: new Date(), resolvedById: w.owner.user.id },
		});
		const [seen] = await getMarkers({ exportId: w.exp1.id, shareToken });
		expect(seen).toMatchObject({ resolvedById: null, resolvedBy: { name: "the team" } });
	});

	it("never close the team's markers", async () => {
		const { shareToken } = await guestWorld();
		const theirs = await f.createMarker(w.exp1, w.catA, { author: w.owner.user });
		await expectStatus(close([theirs.id], true, shareToken), 404);
		expect((await find(theirs.id)).resolvedAt).toBeNull();
	});
});
