// docs/guides/tours/project-access.md: keep both in step
import { findAnchor, icon, type TourDefinition } from "../tour.ts";

export const projectAccessTour: TourDefinition = {
	guideId: "project-access",
	steps: [
		{
			id: "open",
			title: "Access",
			text: `Who can open this project, and how people get in. Open its access list with ${icon("user-group")}.`,
			advance: "click",
			// started from its guide button inside the dialog: it is open already
			skipIf: () => findAnchor("project-access", "add") !== null,
		},
		{
			id: "add",
			title: "Add people",
			text: "Click into the field to see everyone you can add. Type to filter, or enter an e-mail address to invite someone new.",
			advance: "next",
			waitForElement: true,
		},
		{
			id: "people",
			title: "People",
			text: "Everyone with access to all of it first, then who sees only some items inside, then invitations. Behind “items” are the places they see, and the way to give them all of it.",
			advance: "next",
			inert: true,
		},
		{
			id: "done",
			title: "Project access",
			text: "You know how people get in. Restart this tour under PostPin Guides.",
			advance: "done",
		},
	],
};
