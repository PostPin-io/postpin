/**
 * Form of `text` that searches compare: lower case and in one Unicode form (NFC).
 * Without the NFC step a typed "ö" (one character) misses an "ö" stored as "o" plus a
 * combining umlaut, which is how macOS writes file names, and with them many export names.
 */
export function searchKey(text: string) {
	return text.normalize("NFC").toLowerCase();
}

/** Whether `text` contains the user's `search`, ignoring case, Unicode form and outer spaces. */
export function matchesSearch(text: string, search: string) {
	return searchKey(text).includes(searchKey(search.trim()));
}
