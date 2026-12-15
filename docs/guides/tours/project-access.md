---
id: project-access
type: tour
title: Project access
status: implemented
minRole: member
permission: grant.create
trigger: manual
starts: guide button in the "Access" dialog of a project, timeline or export · from PostPin Guides: the latest project the user may give access to, else timeline, else export (`getGuideStart`), where `open` opens the dialog
prerequisites: [may give access (`permission`)]
code:
  - packages/postpin/src/lib/components/guides/tours/project-access.ts
  - packages/postpin/src/lib/components/guides/GuideHost.svelte
  - packages/postpin/src/lib/components/guides/guides.remote.ts
  - packages/postpin/src/lib/components/layout/Breadcrumbs.svelte
  - packages/postpin/src/lib/components/sharing/AccessDialog.svelte
  - packages/postpin/src/lib/components/sharing/AddPeople.svelte
---

# Project access

**Goal:** The user gives someone access to a single project, timeline or export only.

## Steps

1. `open` (click): **Highlights:** the first Access button in the breadcrumbs (the project's, or
   for a timeline or export manager the timeline's or export's). **Title:** "Access". **Text:**
   "Who can open it, and how people get in. Open its access list with [user-group]." Left out when the dialog is open already (started from its
   guide button).
2. `add`: **Highlights:** the search field. **Title:** "Add people". **Text:** "Click into the
   field to see everyone you can add. Type to filter, or enter an e-mail address to invite someone
   new."
3. `people` (inert): **Highlights:** the "People" list. **Title:** "People". **Text:** "Everyone
   with access to all of it first, then who sees only some items inside, then invitations. Behind
   “items” are the places they see, and the way to give them all of it."
4. `done` (done): **Completion card. Title:** "✓ Project access". **Text:** "You know how people
   get in. Restart this tour under PostPin Guides."

## Success feedback

- `done` is the confirmation: "✓ Project access" (no separate toast).

## Notes

- Popover copy is a draft.
- Roles: giving access is `grant.create` (Member and up, as Manager of a project or timeline they
  have a grant on; admins everywhere), inviting by e-mail `invitation.create`. This is how members invite
  people: into the organization only admins do ([invite-team](invite-team.md)).
  Removing access is limited to what the user gave themselves (`grant.delete` is "own" for a member,
  all for an admin), so the tour only explains adding, never removing. Whoever can't open the
  Access dialog (a reviewer) has no guide button.
- Guide button: next to the title of the Access dialog. The organization has no access list, its
  members settings are the place for that ([invite-team](invite-team.md)).
- One dialog without tabs: the search field and one "People" list below it (whole access, then
  "N items", then invitations), so every step's element is on screen. Everyone else to add opens
  from the search field, not as a list of its own. No invite links here: they are not part of the
  access list.
- Limiting access afterwards ("Limit to some timelines…" in the role menu, and the menu of a
  "via project" row that changes or removes this one place only) isn't a step either: like
  removing, it is only for grants the user gave, and the menus and their confirmations explain it.
- Roles per grant ("Editor ▾": Manager, Editor, Reviewer, Viewer) decide what someone may do
  there, capped by their organization role. The tour doesn't explain them step by step; the menu
  describes each role. Giving access needs the Manager role there (`grant.create`).
