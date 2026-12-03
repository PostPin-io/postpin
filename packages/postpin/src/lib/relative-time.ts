const timeOfDay = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const dayAndTime = new Intl.DateTimeFormat(undefined, {
	day: "numeric",
	month: "short",
	hour: "numeric",
	minute: "2-digit",
});
const fullDay = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** The exact moment, for the tooltip of a relative time */
export const exactDateTime = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "short",
});

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/**
 * For tables: always with the time of day, the day as a word while it is today or yesterday:
 * "Today, 14:32", "Yesterday, 09:10", "28 Nov, 10:00"; the year only when it isn't this one
 * (then without the time). A time slightly ahead (clock skew) counts as today.
 */
export function formatRelativeTime(at: Date, now = new Date()): string {
	const days = Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000);
	if (days <= 0) return `Today, ${timeOfDay.format(at)}`;
	if (days === 1) return `Yesterday, ${timeOfDay.format(at)}`;
	if (at.getFullYear() === now.getFullYear()) return dayAndTime.format(at);
	return fullDay.format(at);
}

/**
 * For cards, where space is short: how long ago, in the largest unit that fits: "now", "35 min",
 * "5 h", "3 d", "2 mo", "1 y". The tooltip has the exact moment.
 */
export function formatCompactTime(at: Date, now = new Date()): string {
	const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
	if (minutes < 1) return "now";
	if (minutes < 60) return `${minutes} min`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours} h`;
	const days = Math.floor(hours / 24);
	if (days < 30) return `${days} d`;
	if (days < 365) return `${Math.floor(days / 30)} mo`;
	return `${Math.floor(days / 365)} y`;
}
