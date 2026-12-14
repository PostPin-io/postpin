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
			text: "Search the lists below, or type an e-mail address to invite someone new.",
			advance: "next",
			waitForElement: true,
		},
		{
			id: "grants",
			title: "Who has access",
			text: "Everyone who can open it. Owners and admins see everything, the others were added here or to the whole project.",
			advance: "next",
			inert: true,
		},
		{
			id: "others",
			title: "No access yet",
			text: "Everyone else in your organization. Add gives them access to just this project, timeline or export.",
			advance: "next",
		},
		{
			id: "done",
			title: "Project access",
			text: "You know how people get in. Restart this tour under PostPin Guides.",
			advance: "done",
		},
	],
};
