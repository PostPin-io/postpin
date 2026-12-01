import { displayAspect } from "@postpin-io/shared/media/hls";

/** What displayAspect() needs of an original: select it next to the media */
export const PICTURE_SIZE = { width: true, height: true, rotation: true } as const;

type PictureSize = { width: number | null; height: number | null; rotation: number | null };

/**
 * A timeline with its latest export(s): each media gets its picture's width / height, so the
 * lists can show vertical video in portrait cards. The original's size stays on the server.
 */
export function latestExportsWithAspect<
	T extends { exports: { media: ({ original: PictureSize } & object) | null }[] },
>(timeline: T) {
	return {
		...timeline,
		exports: timeline.exports.map((exp) => {
			if (!exp.media) return { ...exp, media: null };
			const { original, ...media } = exp.media;
			return { ...exp, media: { ...media, aspect: displayAspect(original) } };
		}),
	};
}
