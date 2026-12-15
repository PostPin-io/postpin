---
id: marker-filter
type: tour
title: Filtering markers
status: planned
minRole: everyone
trigger: manual
starts: guide button next to the filter of the marker panel
prerequisites: [first-review]
code:
  - packages/postpin/src/lib/components/review/markers/MarkerPanel.svelte
  - packages/postpin/src/lib/components/review/markers/marker-filter.svelte.ts
---

# Filtering markers

**Goal:** The user can narrow the marker list down to what matters right now.

## Steps

1. `filter`: **Highlights:** the filter controls of the marker panel. **Text:** "Show only the markers you need, e.g. one category."
2. `closed`: **Highlights:** the archive button next to the search. **Text:** "Closed markers are hidden. Show them again with [archive]."
3. `list`: **Highlights:** the marker list. **Text:** "Click a marker to select it; [locate] jumps to its frame."

## Success feedback

- At the end: "✓ Filtering markers: done"

## Notes

- Popover copy is a draft.
- Roles: read-only features, the same for every access, Viewer too (none of the steps needs a
  right beyond `marker.read`, and none asks to add a marker).
- Closing a marker (the [check] button on each card, `marker.resolve`) isn't part of this tour, only
  showing and hiding the closed ones. Closed markers look faded with a green tint while shown.
  The archive button (with the number of hidden ones as a badge) is only there once a marker of the
  export is closed: without one, `closed` is left out.
