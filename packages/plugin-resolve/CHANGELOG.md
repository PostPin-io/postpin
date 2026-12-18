# @postpin-io/resolve-plugin

## 0.13.0

### Minor Changes

- History now shows uploads alongside marker actions. Select an upload to open its export in the browser. Open an action to see all its markers or click a count to see just the new, changed or deleted ones. Changed fields show their previous and new values. Older backups still show their counts when individual changes aren't available. Restoring a backup always covers the entire affected side or sides, even with a filter active.
- Render & Upload can render a part of the timeline. Under Range, tick "Use In/Out from …" to render between the program's In and Out points (the work area in After Effects, the time selection in REAPER, the selected shots in Baselight), or type an In and Out timecode; an empty field stands for the timeline's start or end, and a timecode outside the timeline is refused with where it starts or ends. The disk render covers the same range. Works in DaVinci Resolve, Premiere Pro, After Effects, REAPER and Baselight. The program's own In and Out points stay as they were.
- An upload from a plugin or PostPin Desktop shows on the website while it runs, instead of "Upload incomplete": the export list and the review say what holds it up (uploading, encoding proxies, uploading proxies, finishing), how far it is, the size and speed, and which program uploads. When the program goes quiet for a minute, the upload shows as stalled, with how long it has been silent. Guests see the progress, but not the program. The plugins report to the new `PUT …/exports/{exportId}/upload-progress` every two seconds; an older server without it is simply not asked again.

### Patch Changes

- Click Cancel or press Escape while waiting for a sign-in code or browser approval to return to the login screen. Your server selection stays in place, and approving the old code later won't sign you in.
- Press Enter to sign in from the server URL field, select a timeline or export, toggle the highlighted category, or confirm the folder and file name in Render to disk. In Render & Upload, Enter finishes editing the name or a timecode. Press Cmd+Enter or Ctrl+Enter to start the render and upload when the button is enabled.
- The plugins follow the timeline open in the program: when another one is opened there, the panel switches to it as soon as it gets the focus back, with that timeline's destinations, instead of showing the old one until it was restarted. Render & Upload, the marker sync, Delete all markers and Undo check the open timeline first: if it isn't the one the panel shows, they stop before reading or writing anything, say which timeline is open now, and the panel switches to it. Before, they could send the markers or the render of the newly opened timeline to the old timeline's export.
- DaVinci Resolve: markers are read on their real frames again. Resolve can report marker frames one frame low, and the plugin's check for it could be fooled, so a sync, a backup or an undo could move markers one frame early. The plugin now checks by writing, which Resolve does on the real frames.

## 0.12.1

### Patch Changes

- **Upload errors** now show the HTTP status when the server sends no explanation. If the server refuses to finish an upload with HTTP 403, the message suggests trying the web app.

## 0.12.0

No changes in this release.

## 0.11.0

No changes in this release.

## 0.10.0

No changes in this release.

## 0.9.1

No changes in this release.

## 0.9.0

No changes in this release.

## 0.8.0

### Patch Changes

- The Resolve plugin also runs in DaVinci Resolve Studio 20.1 and newer, not only in the latest version; before 21.1.2 the timeline shows without a thumbnail. An older Resolve gets a message naming the version the plugin needs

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

- feat: the plugins are for members and up – a reviewer can't sign a plugin in any more (the device page says why), the plugin API refuses reviewers, and the plugins show "The plugin needs the Member role" instead of an error

## 0.3.0

### Minor Changes

- **Faster uploads**: The render starts uploading right away while the plugin encodes the review versions on your computer, so the export is ready to review sooner.
- **Server version check**: If your PostPin server needs a different plugin version, the plugin says so and links to the right download.

### Patch Changes

- **Windows**: Window buttons follow dark mode, and dragging the window works again.
- **Text selection**: Text in the plugin can no longer be selected by accident.

## 0.2.0

### Minor Changes

- **First release**: The PostPin plugin for DaVinci Resolve 21.2, as an installer for macOS (signed and notarized) and Windows (x64 and arm64).
  - Render and upload a timeline, with a snapshot of its clips in their clip colors.
  - Markers sync in both directions, matched to categories by color.
