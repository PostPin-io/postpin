# @postpin-io/aftereffects-plugin

## 0.13.0

### Minor Changes

- History now shows uploads alongside marker actions. Select an upload to open its export in the browser. Open an action to see all its markers or click a count to see just the new, changed or deleted ones. Changed fields show their previous and new values. Older backups still show their counts when individual changes aren't available. Restoring a backup always covers the entire affected side or sides, even with a filter active.
- Render & Upload can render a part of the timeline. Under Range, tick "Use In/Out from …" to render between the program's In and Out points (the work area in After Effects, the time selection in REAPER, the selected shots in Baselight), or type an In and Out timecode; an empty field stands for the timeline's start or end, and a timecode outside the timeline is refused with where it starts or ends. The disk render covers the same range. Works in DaVinci Resolve, Premiere Pro, After Effects, REAPER and Baselight. The program's own In and Out points stay as they were.
- An upload from a plugin or PostPin Desktop shows on the website while it runs, instead of "Upload incomplete": the export list and the review say what holds it up (uploading, encoding proxies, uploading proxies, finishing), how far it is, the size and speed, and which program uploads. When the program goes quiet for a minute, the upload shows as stalled, with how long it has been silent. Guests see the progress, but not the program. The plugins report to the new `PUT …/exports/{exportId}/upload-progress` every two seconds; an older server without it is simply not asked again.

### Patch Changes

- Click Cancel or press Escape while waiting for a sign-in code or browser approval to return to the login screen. Your server selection stays in place, and approving the old code later won't sign you in.
- Press Enter to sign in from the server URL field, select a timeline or export, toggle the highlighted category, or confirm the folder and file name in Render to disk. In Render & Upload, Enter finishes editing the name or a timecode. Press Cmd+Enter or Ctrl+Enter to start the render and upload when the button is enabled.
- The plugins follow the timeline open in the program: when another one is opened there, the panel switches to it as soon as it gets the focus back, with that timeline's destinations, instead of showing the old one until it was restarted. Render & Upload, the marker sync, Delete all markers and Undo check the open timeline first: if it isn't the one the panel shows, they stop before reading or writing anything, say which timeline is open now, and the panel switches to it. Before, they could send the markers or the render of the newly opened timeline to the old timeline's export.

## 0.12.1

### Patch Changes

- **Upload errors** now show the HTTP status when the server sends no explanation. If the server refuses to finish an upload with HTTP 403, the message suggests trying the web app.

## 0.12.0

No changes in this release.

## 0.11.0

No changes in this release.

## 0.10.0

### Minor Changes

- New plugin for After Effects (Beta) 27.1 and newer: render and upload the active composition, through the Render Queue or Media Encoder, and sync PostPin's markers with its composition markers. Render to disk with any output module template. Its install tutorial and download are in the web app.
