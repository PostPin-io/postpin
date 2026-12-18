# @postpin-io/plugin-electron

## 0.13.0

### Minor Changes

- Render & Upload can render a part of the timeline. Under Range, tick "Use In/Out from …" to render between the program's In and Out points (the work area in After Effects, the time selection in REAPER, the selected shots in Baselight), or type an In and Out timecode; an empty field stands for the timeline's start or end, and a timecode outside the timeline is refused with where it starts or ends. The disk render covers the same range. Works in DaVinci Resolve, Premiere Pro, After Effects, REAPER and Baselight. The program's own In and Out points stay as they were.

### Patch Changes

- Click Cancel or press Escape while waiting for a sign-in code or browser approval to return to the login screen. Your server selection stays in place, and approving the old code later won't sign you in.

## 0.12.1

No changes in this release.

## 0.12.0

### Patch Changes

- An upload from the plugin or PostPin Desktop no longer hangs for a quarter of an hour when the connection to the storage stops answering: a part that moves nothing for a minute starts over, up to five times

## 0.11.0

### Minor Changes

- A PostPin category named after the program and one of its colours or categories ("Resolve Green", "Baselight VFX") now always gets exactly that one when syncing to the program, matched by name without case, instead of the colour nearest to its colour in PostPin, which could pick a similar one and write the category into the marker as a tag. Baselight adds a category it doesn't have yet: syncing "Baselight VFX" to a scene without "VFX" creates the mark category "VFX" in PostPin's colour, and the marks go into it instead of carrying "#Baselight VFX" in their note. A name the scene already uses, also for a strip category, is never overwritten; a category that couldn't be added stays a tag, with a warning

## 0.10.0

No changes in this release.

## 0.9.1

No changes in this release.

## 0.9.0

No changes in this release.

## 0.8.0

No changes in this release.

## 0.7.0

No changes in this release.

## 0.6.1

No changes in this release.

## 0.6.0

### Minor Changes

- feat: smarter marker sync in the plugins. A sync now only transfers what changed since the last one, keeps changes made on the other side, and shows a preview first: new and changed markers on the left, deleted ones on the right, sorted by timecode. "Add & update" never deletes anything, "Match" makes the other side exactly the same, and single markers can be left out with a click. Markers deleted in PostPin no longer come back with the next sync.
  Every sync and "Clear all markers" backs up the markers first; the new History in the plugin undoes any of them.
  Exports uploaded in the browser that start at another timecode than the timeline (e.g. 00:00:00:00 instead of 01:00:00:00) now land on the right frames. In DaVinci Resolve, a marker whose frame is already taken goes on the next free frame instead of failing, and markers that couldn't be written are listed with the reason.
  The plugins need the new server version (API version 2).
- feat: the plugins remember the chosen timeline and export for each timeline you work on, also after a restart. A new export can be named before Render & Upload (otherwise it's named after the timeline with date and time), the render to disk settings have their own dialog, and messages show as short toasts.
- feat(plugins): "Additionally render to disk" in the Resolve plugin now renders the timeline with a chosen preset into a folder while the export uploads; the marker buttons show which way the markers go (editing app ⇄ PostPin) with a marker animation while syncing, and disabled actions explain why they can't run yet

### Patch Changes

- fix: improved error and offline handling
