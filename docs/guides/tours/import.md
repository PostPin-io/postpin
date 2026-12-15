---
id: import
type: tour
title: Importing markers
status: planned
minRole: everyone
needs: markers
permission: marker.create
trigger: manual
starts: guide button in the ⋯ menu (cuts and import) of the player bar
prerequisites: [first-review, may create markers (`permission`)]
code:
  - packages/postpin/src/lib/components/review/timeline-data/TimelineDataMenu.svelte
  - packages/postpin/src/lib/components/review/timeline-data/TimelineDataImport.svelte
---

# Importing markers

**Goal:** The user can bring existing markers, subtitles and timeline data into PostPin.

## Steps

1. `marker-import`: **Highlights:** the marker import. **Text:** "Import markers from a file."
2. `subtitles`: **Highlights:** the subtitle import. **Text:** "Import subtitles (SRT, WebVTT): shown over the video, or as markers."
3. `timeline-data`: **Highlights:** the timeline data import. **Text:** "Import timeline data, e.g. for exact cuts."

## Success feedback

- At the end: "✓ Importing markers: done"

## Notes

- Popover copy is a draft.
- Roles: `marker-import` creates markers (`marker.create`, a Reviewer right; a viewer has no
  import menu and no guide button, `onExport` when built). `timeline-data` is
  **optional**: replacing the timeline's tracks counts as a new version and needs `export.upload` (Editor
  access and up, see `importCutList`), so it is left out for a reviewer. Importing only the markers of a cut
  list is `marker.create`, like `marker-import`. `subtitles` as markers is `marker.create` too; as subtitles over the video it changes the
  export for everyone and needs `export.upload` (`importSubtitleTrack`).
