import { commandKeyLabel, isApplePlatform } from "#lib/keyboard.ts";

export type Shortcut = {
	/** Key combinations that do the same, each one a list of keys pressed together */
	keys: string[][];
	label: string;
};

export type ShortcutGroup = { title: string; shortcuts: Shortcut[] };

/**
 * The review page's shortcuts, for the shortcuts modal in the account menu. Keep in sync with handleReviewShortcut, the
 * MarkerPanel and the PointerSelector, which handle them. Guests paste within their link's export.
 */
export function reviewShortcutGroups({
	share,
	apple,
	markers = "edit",
}: {
	share: boolean;
	apple?: boolean;
	/**
	 * What the user does with markers here: add and change them, only look at them (a Viewer), or
	 * nothing (a share link without the marker panel). Only shortcuts that do something are listed
	 */
	markers?: "edit" | "read" | "none";
}): ShortcutGroup[] {
	const isApple = apple ?? isApplePlatform();
	const cmd = commandKeyLabel(isApple).replace(/\+$/, "");
	const edit = markers === "edit";
	const groups: ShortcutGroup[] = [
		{
			title: "Playback",
			shortcuts: [
				{ keys: [["Space"]], label: "Play / pause" },
				{ keys: [["+"], ["-"]], label: "Faster / slower" },
				{ keys: [["F"]], label: "Fullscreen" },
				{ keys: [["L"]], label: "Video on top / on the left" },
				{ keys: [["G"]], label: "Shot grid / video" },
				{ keys: [["S"]], label: "Safe zones for Reels / TikTok (vertical video)" },
			],
		},
		{
			title: "Navigation",
			shortcuts: [
				{ keys: [["←"], ["→"]], label: "Previous / next marker" },
				{ keys: [["↑"], ["↓"]], label: "Previous / next cut" },
				{
					keys: [
						[cmd, "←"],
						[cmd, "→"],
					],
					label: "One frame back / forward",
				},
				{
					keys: [
						[cmd, "⇧", "←"],
						[cmd, "⇧", "→"],
					],
					label: "One second back / forward",
				},
				{ keys: [["Home"], ["End"]], label: "Start / end" },
			],
		},
		{
			title: "Markers",
			shortcuts: [
				...(edit
					? [
							{ keys: [["M"]], label: "New marker" },
							{ keys: [["E"]], label: "Show / fold away the marker editor" },
							{ keys: [["I"], ["O"]], label: "Set in / out point for the next marker" },
							{ keys: [["C"], ["⇧", "X"]], label: "Clear in and out" },
							{ keys: [["⌥", "Drag"]], label: "Drag a marker into a range, or resize a range" },
							{ keys: [["P"]], label: "Draw on the frame" },
						]
					: []),
				{ keys: [[cmd, "A"]], label: "Select all markers" },
				{ keys: [["Esc"]], label: "Clear the selection" },
				...(edit ? [{ keys: [[cmd, "⌫"]], label: "Delete selected markers" }] : []),
				// Also for who only reads: pasted on an export where they leave markers
				{ keys: [[cmd, "C"]], label: "Copy selected markers" },
				...(edit
					? [
							{ keys: [[cmd, "X"]], label: "Cut selected markers" },
							{
								keys: [[cmd, "V"]],
								label: share
									? "Paste markers at the playhead"
									: "Paste markers at the playhead, also on another export",
							},
							{ keys: [[cmd, "Z"]], label: "Undo a marker change" },
							{
								keys: isApple
									? [[cmd, "⇧", "Z"]]
									: [
											[cmd, "⇧", "Z"],
											[cmd, "Y"],
										],
								label: "Redo a marker change",
							},
						]
					: []),
			],
		},
		{
			title: "Timeline",
			shortcuts: [{ keys: [[cmd, "Scroll"]], label: "Zoom" }],
		},
		{
			title: "Help",
			shortcuts: [{ keys: [["?"]], label: "Show this list" }],
		},
	];
	if (markers !== "none") return groups;
	// No markers on this page: neither the group nor going from marker to marker
	return groups
		.filter((g) => g.title !== "Markers")
		.map((g) => ({
			...g,
			shortcuts: g.shortcuts.filter((sc) => sc.label !== "Previous / next marker"),
		}));
}
