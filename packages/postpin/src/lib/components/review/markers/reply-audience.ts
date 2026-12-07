import type { ReviewMarker } from "./types";

/**
 * Who reads a reply to the marker:
 * - `guest`: written by a guest; the team reads it, and the other guests while it's shared
 * - `choice`: the team on a marker guests see, who may write to them: "Reply" or "Internal"
 * - `internal`: the team on a marker guests see, without the right to write to them
 * - `team`: guests don't see the marker, so neither the reply
 */
export type ReplyAudience = "guest" | "choice" | "internal" | "team";

export function replyAudience(
	marker: Pick<ReviewMarker, "guestVisible" | "canRespondToGuests">,
	isGuest: boolean,
): ReplyAudience {
	if (isGuest) return "guest";
	if (!marker.guestVisible) return "team";
	return marker.canRespondToGuests ? "choice" : "internal";
}

/** "Anna" while only the marker's guest sees it ("the guest" without a name), "guests" while it's shared */
export const guestRecipients = (marker: Pick<ReviewMarker, "shared" | "guest">) =>
	marker.shared ? "guests" : (marker.guest?.name ?? "the guest");

type ResponseAuthor = {
	author: { name: string } | null;
	guest: { name: string | null } | null;
};

/** The team member's name, or the guest's marked as such */
export function responseAuthorName(r: ResponseAuthor) {
	if (r.author) return r.author.name;
	if (r.guest) return `${r.guest.name ?? "Guest"} (guest)`;
	return "Deleted User";
}

/**
 * Set apart for the team where guests see the marker: a note they don't see. Elsewhere every
 * response is the team's alone anyway, and guests never get the notes
 */
export const isInternalNote = (
	marker: Pick<ReviewMarker, "guestVisible">,
	response: { visibleToGuests: boolean },
	isGuest: boolean,
) => !isGuest && marker.guestVisible && !response.visibleToGuests;
