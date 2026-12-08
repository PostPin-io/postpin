import * as env from "$app/env/private";
import * as v from "valibot";
import { getPresignedUrl } from "@postpin-io/shared/storage";
import { seekSprites, type SeekSprites } from "@postpin-io/shared/types/SeekSprites";
import { readyShotThumbnails, type ShotThumbnails } from "@postpin-io/shared/types/ShotThumbnails";
import { prisma } from "#lib/server/database.ts";
import { s3PresignClient } from "#lib/server/storage.ts";

/** Default of getPresignedUrl; guests pass a shorter one (shareUrlLifetime) */
const DEFAULT_LIFETIME = 60 * 60;

/** null while the media has none (not generated yet). Callers check access first. */
export async function seekSpriteUrls(mediaId: string, lifetime = DEFAULT_LIFETIME) {
	const media = await prisma.media.findUnique({
		where: { id: mediaId },
		select: { seekSprites: true },
	});
	if (!media?.seekSprites) return null;
	const { sheets, small } = v.parse(seekSprites, media.seekSprites);
	const sign = (count: number, isSmall: boolean) =>
		Promise.all(
			Array.from({ length: count }, (_, index) =>
				getPresignedUrl(
					s3PresignClient,
					env,
					{ mediaId, type: "sprite", index, small: isSmall },
					"get",
					lifetime,
				),
			),
		);
	return {
		seekSprites: media.seekSprites as SeekSprites,
		urls: await sign(sheets, false),
		/** The sheets of the small tiles, loaded ahead; none on sprites from before there were two sizes */
		smallUrls: await sign(small?.sheets ?? 0, true),
	};
}

/** null while the media has none (not generated yet). Callers check access first. */
export async function shotThumbnailUrls(mediaId: string, lifetime = DEFAULT_LIFETIME) {
	const media = await prisma.media.findUnique({
		where: { id: mediaId },
		select: { shotThumbnails: true },
	});
	if (!media?.shotThumbnails) return null;
	const thumbnails = media.shotThumbnails as ShotThumbnails;
	const { count, width, height, generation, large } = thumbnails;
	// while the render runs, only the shots that have their image; null for the others
	const ready = readyShotThumbnails(thumbnails);
	const urls = (asLarge: boolean) =>
		Promise.all(
			Array.from({ length: count }, (_, index) =>
				index < ready
					? getPresignedUrl(
							s3PresignClient,
							env,
							{ mediaId, type: "shotThumbnails", generation, index, large: asLarge },
							"get",
							lifetime,
						)
					: null,
			),
		);
	return {
		count,
		width,
		height,
		urls: await urls(false),
		/** Presigning is local, so these cost nothing until a big tile loads one */
		large: large ? { ...large, urls: await urls(true) } : null,
	};
}
