---
id: shortcuts
type: tour
title: Keyboard shortcuts
status: planned
minRole: everyone
trigger: manual
starts: guide button in the player's menu bar
prerequisites: [] # not first-review: a viewer never does it, and this tour only plays
code:
  - packages/postpin/src/lib/components/review/shortcuts/review-shortcuts.ts
---

# Keyboard shortcuts

**Goal:** The user knows the most important player shortcuts.

## Steps

1. `playback`: **Highlights:** the player. **Text:** "Play/pause, step frame by frame, jump between markers."

## Success feedback

- At the end: "✓ Keyboard shortcuts: done"

## Notes

- Popover copy is a draft.
- All shortcuts are listed in the shortcuts modal (account menu, `shortcut-list.ts`); the tour only
  shows the few for playing. Layout (<kbd>L</kbd>) and safe zones (<kbd>S</kbd>) are left out:
  they only matter for vertical video.
- Roles: read-only features, the same for every access, Viewer too (none of the steps needs a
  right beyond `marker.read`, and none asks to add a marker).
