import { beforeEach, describe, expect, it } from "vitest";
import { Persona } from "../../../../../helpers/persona.ts";
import {
	deleteSubtitleTrack,
	getSubtitleTracks,
	importSubtitleTrack,
} from "#lib/components/review/timeline-data/subtitles.remote.ts";
import { createShareGuest } from "#lib/server/share-guests.ts";
import { contentWorld, signInAs, type ContentWorld } from "../../../../../helpers/content-world.ts";
import { fakeCookies } from "../../../../../helpers/cookies.ts";
import { prisma } from "../../../../../helpers/db.ts";
import { expectStatus } from "../../../../../helpers/expect.ts";
import * as f from "../../../../../helpers/factories.ts";
import { signIn, signOut, useCookies } from "../../../../../helpers/request-event.ts";

const { MEMBER, REVIEWER } = Persona;
const FPS_24 = { fpsNumerator: 24, fpsDenominator: 1, dropFrame: false };

let w: ContentWorld;

beforeEach(async () => {
	w = await contentWorld();
	// a plugin export: 24 fps from 01:00:00:00, 10 s
	await prisma.export.update({
		where: { id: w.exp1.id },
		data: {
			timelineSnapshot: {
				id: "tl",
				name: "Cut",
				frameRate: FPS_24,
				startFrameIndex: 86400,
				durationFrameCount: 240,
				tracks: [],
				mediaItems: [],
				metadata: {},
			} as never,
			media: { update: { status: "COMPLETED" } },
		},
	});
});

const cue = (start: number, end: number, text = "Hallo") => ({ start, end, text });

describe("importSubtitleTrack", () => {
	it("placed on the video: in timecodes moved to its start, past the end left out", async () => {
		await signInAs(w.org, MEMBER, [{ timelineId: w.tl1.id }]);
		const res = await importSubtitleTrack({
			exportId: w.exp1.id,
			name: "Deutsch",
			cues: [cue(3601, 3602), cue(3609, 3612, "bis zum Ende"), cue(3620, 3621)],
		});
		expect(res).toMatchObject({ cues: 2, skipped: 1 });
		expect(await getSubtitleTracks({ exportId: w.exp1.id })).toEqual([
			{
				id: res.id,
				name: "Deutsch",
				cues: [cue(1, 2), cue(9, 10, "bis zum Ende")],
			},
		]);
	});

	it("400 when no subtitle is inside the video", async () => {
		signIn(w.owner.user, w.org.id);
		const res = await expectStatus(
			importSubtitleTrack({ exportId: w.exp1.id, name: "X", cues: [cue(30, 31)] }),
			400,
		);
		expect(res.body.message).toMatch(/inside the video/);
	});

	it("a reviewer may not add or remove subtitles: they change the export for everyone", async () => {
		const track = await prisma.subtitleTrack.create({
			data: { exportId: w.exp1.id, name: "EN", cues: [cue(1, 2)] },
		});
		await signInAs(w.org, REVIEWER, [{ timelineId: w.tl1.id }]);
		await expectStatus(
			importSubtitleTrack({ exportId: w.exp1.id, name: "X", cues: [cue(1, 2)] }),
			403,
		);
		await expectStatus(deleteSubtitleTrack({ exportId: w.exp1.id, trackId: track.id }), 403);
		// but sees them
		expect(await getSubtitleTracks({ exportId: w.exp1.id })).toHaveLength(1);
	});

	it("404 without access to the export, 401 when signed out", async () => {
		await signInAs(w.org, MEMBER, [{ timelineId: w.tl2.id }]);
		await expectStatus(getSubtitleTracks({ exportId: w.exp1.id }), 404);
		signOut();
		await expectStatus(
			importSubtitleTrack({ exportId: w.exp1.id, name: "X", cues: [cue(1, 2)] }),
			401,
		);
	});
});

describe("deleteSubtitleTrack", () => {
	it("removes the export's track; another export's id is not found", async () => {
		const track = await prisma.subtitleTrack.create({
			data: { exportId: w.exp1.id, name: "EN", cues: [cue(1, 2)] },
		});
		signIn(w.owner.user, w.org.id);
		await expectStatus(deleteSubtitleTrack({ exportId: w.exp2.id, trackId: track.id }), 404);
		await deleteSubtitleTrack({ exportId: w.exp1.id, trackId: track.id });
		expect(await prisma.subtitleTrack.count()).toBe(0);
	});
});

describe("share guests", () => {
	it("see the subtitles of their link's export", async () => {
		await prisma.subtitleTrack.create({
			data: { exportId: w.exp1.id, name: "EN", cues: [cue(1, 2)] },
		});
		const link = await f.createShareLink(w.exp1, { creator: w.owner.user });
		const cookies = fakeCookies().cookies;
		await createShareGuest(cookies, link, "Anna");
		signOut();
		useCookies(cookies);
		expect(await getSubtitleTracks({ exportId: w.exp1.id, shareToken: link.token })).toMatchObject([
			{ name: "EN" },
		]);
		// a token for this export reveals nothing about another
		await expectStatus(getSubtitleTracks({ exportId: w.exp2.id, shareToken: link.token }), 404);
	});
});
