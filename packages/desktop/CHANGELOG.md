# @postpin-io/desktop

## 0.13.0

### Minor Changes

- History now shows uploads alongside marker actions. Select an upload to open its export in the browser. Open an action to see all its markers or click a count to see just the new, changed or deleted ones. Changed fields show their previous and new values. Older backups still show their counts when individual changes aren't available. Restoring a backup always covers the entire affected side or sides, even with a filter active.
- Render & Upload can render a part of the timeline. Under Range, tick "Use In/Out from …" to render between the program's In and Out points (the work area in After Effects, the time selection in REAPER, the selected shots in Baselight), or type an In and Out timecode; an empty field stands for the timeline's start or end, and a timecode outside the timeline is refused with where it starts or ends. The disk render covers the same range. Works in DaVinci Resolve, Premiere Pro, After Effects, REAPER and Baselight. The program's own In and Out points stay as they were.
- The plugins have a new layout made for a docked panel: the program and its open timeline sit in one line at the top, Render & Upload and Markers are tabs (PostPin Desktop adds Upload files), and the main button stays at the bottom. The marker history opens from the ⟲ button at the top.

  Markers shows both sides at once: your editing program on the left, PostPin on the right, one row per marker by timecode, with what's new, changed, done or deleted on each side. The arrows between them stage what moves across, the target shows the result dashed, and nothing changes until Apply. Send all and Get all take the new and changed markers of one side, a note below offers the deletions they left out, and the filter limits both. One Apply writes both directions with one backup, so the Undo right under its message takes it all back. The mini timeline and the filter stay in view while the rows scroll. A click on a marker moves the playhead there in DaVinci Resolve, Premiere Pro, After Effects, Pro Tools, REAPER and Baselight, and a PostPin marker can be opened in the browser or ticked off right in the plugin. The plugin tutorial in the web app shows the new panel.

  A link to a review page with `?marker=<id>` selects that marker and pauses on it.

- An upload from a plugin or PostPin Desktop shows on the website while it runs, instead of "Upload incomplete": the export list and the review say what holds it up (uploading, encoding proxies, uploading proxies, finishing), how far it is, the size and speed, and which program uploads. When the program goes quiet for a minute, the upload shows as stalled, with how long it has been silent. Guests see the progress, but not the program. The plugins report to the new `PUT …/exports/{exportId}/upload-progress` every two seconds; an older server without it is simply not asked again.

### Patch Changes

- Baselight uploads come out in the grade's colours. The render for the upload took the colour space of the scene's first deliverable, which is the working space (T-Log) unless one is set, so the export looked flat and grey. It now renders in Web Video Rec.709 (Rec.1886 in Baselight versions without it) and tags the movie as BT.709. A deliverable already set to Rec.1886, Web Video or sRGB keeps its colour space.

  To choose for yourself, add a deliverable named "PostPin" in Baselight's Render view: the upload then renders with its format, colour space, burn-ins and mask, only as an H.264 movie. It can stay disabled, so the scene's own renders leave it out.

- Click Cancel or press Escape while waiting for a sign-in code or browser approval to return to the login screen. Your server selection stays in place, and approving the old code later won't sign you in.
- Press Enter to sign in from the server URL field, select a timeline or export, toggle the highlighted category, or confirm the folder and file name in Render to disk. In Render & Upload, Enter finishes editing the name or a timecode. Press Cmd+Enter or Ctrl+Enter to start the render and upload when the button is enabled.
- The plugins follow the timeline open in the program: when another one is opened there, the panel switches to it as soon as it gets the focus back, with that timeline's destinations, instead of showing the old one until it was restarted. Render & Upload, the marker sync, Delete all markers and Undo check the open timeline first: if it isn't the one the panel shows, they stop before reading or writing anything, say which timeline is open now, and the panel switches to it. Before, they could send the markers or the render of the newly opened timeline to the old timeline's export.

## 0.12.1

### Patch Changes

- **Upload errors** now show the HTTP status when the server sends no explanation. If the server refuses to finish an upload with HTTP 403, the message suggests trying the web app.

## 0.12.0

### Minor Changes

- PostPin Desktop uploads video files without an editing program: drop them on the window, or use "Upload it with PostPin Desktop" in the web app's upload dialog. It encodes the review versions on your computer and uploads them first, so the export can be reviewed while the original still uploads, and continues an interrupted upload where it stopped, also after a restart

## 0.11.0

### Minor Changes

- A PostPin category named after the program and one of its colours or categories ("Resolve Green", "Baselight VFX") now always gets exactly that one when syncing to the program, matched by name without case, instead of the colour nearest to its colour in PostPin, which could pick a similar one and write the category into the marker as a tag. Baselight adds a category it doesn't have yet: syncing "Baselight VFX" to a scene without "VFX" creates the mark category "VFX" in PostPin's colour, and the marks go into it instead of carrying "#Baselight VFX" in their note. A name the scene already uses, also for a strip category, is never overwritten; a category that couldn't be added stays a tag, with a warning
- PostPin Desktop runs on Linux: as an AppImage, a .deb and an .rpm for x64, with its own ffmpeg built for Linux. There it works with REAPER, Baselight and FilmCraft, the programs that have a Linux version. Everywhere, PostPin Desktop only offers the programs that run on the computer's system, so Baselight no longer shows up on Windows. The install tutorial offers Linux for these programs and explains the AppImage and the packages.

## 0.10.0

### Minor Changes

- PostPin Desktop works with Baselight: pull and push timeline marks, render and upload the scene, and a timeline snapshot with the shots. PostPin puts a script into Baselight's scripts folder, which tells PostPin where the running Baselight's FLAPI server is. Tried with Baselight LOOK 7.0.3 on macOS
- PostPin Desktop works with SoundCraft: pull and push markers (its memory locations, selections for ranges, with comments and colours), upload the session's picture with the bounced mix, and a timeline snapshot with the tracks and clips. The picture is put together from the video clips (gaps black, the top track in front), a session without video uploads on black. Like FilmCraft and EffectCraft, PostPin starts SoundCraft with remote control. Tried with SoundCraft 0.21 on macOS

### Patch Changes

- The Program switch shows the programs' app icons, with Pro Tools, REAPER and Baselight first and the ArtCraft apps after them

## 0.9.1

No changes in this release.

## 0.9.0

### Minor Changes

- PostPin Desktop connects to EffectCraft: pull and push composition markers, render and upload the active composition, and render to disk with EffectCraft's output module templates. The review timeline shows each rendered layer as a track. PostPin starts EffectCraft with remote control, so quit EffectCraft first if it's already open

## 0.8.0

### Minor Changes

- PostPin Desktop connects to FilmCraft: pull and push markers, and render and upload the timeline. PostPin starts FilmCraft with remote control, so quit FilmCraft first if it's already open
- PostPin Desktop connects to REAPER: pull and push markers and regions, render and upload the project, and a timeline snapshot with the items. PostPin sets REAPER up by itself the first time, while REAPER is closed: a script, an action for it and a password-protected web interface of its own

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

### Patch Changes

- feat(plugins): "Additionally render to disk" in the Resolve plugin now renders the timeline with a chosen preset into a folder while the export uploads; the marker buttons show which way the markers go (editing app ⇄ PostPin) with a marker animation while syncing, and disabled actions explain why they can't run yet
- feat: the plugins are for members and up – a reviewer can't sign a plugin in any more (the device page says why), the plugin API refuses reviewers, and the plugins show "The plugin needs the Member role" instead of an error

## 0.3.0

### Minor Changes

- **Faster uploads**: The render starts uploading right away while PostPin Desktop encodes the review versions on your computer, so the export is ready to review sooner.
- **Server version check**: If your PostPin server needs a different version of PostPin Desktop, you get an update offer instead of errors. Updates only install versions that work with your server.

### Patch Changes

- **Windows**: Window buttons follow dark mode, and dragging the window works again.
- **Text selection**: Text in the app can no longer be selected by accident.

## 0.2.0

### Minor Changes

- **First release**: PostPin Desktop connects Pro Tools to PostPin, for macOS (signed and notarized) and Windows.
  - Render and upload the session, with a snapshot of its timeline.
  - Markers sync in both directions and land on the ruler you can see.
  - Without an edit selection, it renders the range of all clips. Projects and timelines are named after the session and its folder.
  - A program switcher for the programs PostPin Desktop supports.
  - Updates itself.
