import { isReservedCategoryName } from "@postpin-io/shared/logic/marker-categories";

// Markers carry their category as a "#Name" first line, followed by a blank line and the description.
// A first line like "#2 check again" can also be the description itself, so "#Name" only counts as
// the tag when a blank line follows (the way withCategoryTag writes it), or when it names one of the
// project's categories (compared without case).
export function parseCategoryTag(description: string, knownNames: Iterable<string>) {
	const [firstLine, ...rest] = description.split("\n");
	const name = firstLine!.substring(1).trim();
	if (!firstLine!.startsWith("#") || !name) return { categoryName: null, description };
	const blankLineAfter = rest.length > 0 && rest[0]!.trim() === "";
	if (!blankLineAfter && !isKnown(name, knownNames)) return { categoryName: null, description };
	return {
		categoryName: name,
		description: rest.join("\n").trimStart(),
	};
}

function isKnown(name: string, knownNames: Iterable<string>) {
	const lower = name.toLowerCase();
	for (const known of knownNames) if (known.toLowerCase() === lower) return true;
	return false;
}

export function withCategoryTag(categoryName: string, description: string | null) {
	return description ? `#${categoryName}\n\n${description}` : `#${categoryName}`;
}

// A closed (done) marker carries "#Done" in the same first line: on its own, or after the category
// ("#VFX #Done"). Users can type it in the NLE to close a marker, or remove it to reopen one.
export const DONE_TAG = "#Done";
const DONE_SUFFIX = /\s+#done\s*$/i;

/** The marker's tags and its description without them: category (see parseCategoryTag) and done */
export function parseMarkerTags(description: string, knownNames: Iterable<string>) {
	const parsed = parseTags(description, knownNames);
	// "Done" is no category name (PostPin refuses it): "#Done #Done" is just closed
	if (parsed.categoryName && isReservedCategoryName(parsed.categoryName)) {
		return { ...parsed, categoryName: null };
	}
	return parsed;
}

function parseTags(description: string, knownNames: Iterable<string>) {
	const [firstLine, ...rest] = description.split("\n");
	const first = firstLine!.trim();
	if (first.toLowerCase() === DONE_TAG.toLowerCase()) {
		return { categoryName: null, description: rest.join("\n").trimStart(), resolved: true };
	}
	if (first.startsWith("#") && DONE_SUFFIX.test(first)) {
		const withoutDone = [first.replace(DONE_SUFFIX, ""), ...rest].join("\n");
		const parsed = parseCategoryTag(withoutDone, knownNames);
		// "#Name #Done" with an unknown name and no blank line: still the tag line, not a description
		if (parsed.categoryName === null) {
			return {
				categoryName: first.replace(DONE_SUFFIX, "").substring(1).trim() || null,
				description: rest.join("\n").trimStart(),
				resolved: true,
			};
		}
		return { ...parsed, resolved: true };
	}
	return { ...parseCategoryTag(description, knownNames), resolved: false };
}

/** The description as the NLE gets it: "#Category", "#Done" or both in the first line */
export function withMarkerTags(
	categoryName: string | null,
	resolved: boolean,
	description: string | null,
) {
	const tags = [categoryName && `#${categoryName}`, resolved && DONE_TAG].filter(Boolean).join(" ");
	if (!tags) return description ?? "";
	return description ? `${tags}\n\n${description}` : tags;
}
