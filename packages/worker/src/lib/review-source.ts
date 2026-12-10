import type { SourceRef } from "../executor/steps.ts";
import { prisma } from "./database.ts";

/**
 * What the picture steps read: the original, or while it still uploads after its proxies (see
 * Media.originalPending) the largest finished proxy, which shows the same picture.
 */
export async function reviewSource(mediaId: string): Promise<SourceRef> {
	const media = await prisma.media.findUnique({
		where: { id: mediaId },
		select: { originalPending: true },
	});
	if (!media?.originalPending) return { kind: "original" };
	const proxy = await prisma.mediaFile.findFirst({
		where: { proxyOfId: mediaId, status: "COMPLETED" },
		orderBy: { height: "desc" },
		select: { id: true },
	});
	if (!proxy) throw new Error("The original is still uploading and there is no proxy to read");
	return { kind: "proxy", proxyId: proxy.id };
}
