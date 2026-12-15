# @postpin-io/plugin-core

## 0.12.1

### Patch Changes

- **Upload errors** now show the HTTP status when the server sends no explanation. If the server refuses to finish an upload with HTTP 403, the message suggests trying the web app.

## 0.12.0

No changes in this release.

## 0.11.0

### Minor Changes

- A PostPin category named after the program and one of its colours or categories ("Resolve Green", "Baselight VFX") now always gets exactly that one when syncing to the program, matched by name without case, instead of the colour nearest to its colour in PostPin, which could pick a similar one and write the category into the marker as a tag. Baselight adds a category it doesn't have yet: syncing "Baselight VFX" to a scene without "VFX" creates the mark category "VFX" in PostPin's colour, and the marks go into it instead of carrying "#Baselight VFX" in their note. A name the scene already uses, also for a strip category, is never overwritten; a category that couldn't be added stays a tag, with a warning
- Done markers stay in PostPin only, the program shows what's open: a pull no longer brings markers closed in PostPin into the program and takes the ones it has out of it, and a push takes out the markers it closes (#Done typed in the program). Opened again in PostPin, a marker comes back with the next pull. Taking a done marker out deletes nothing, so it happens in "Add & update" too; the preview shows these lines with the archive icon on the right ("Removed"), each can be left out, and the backup lets the history undo it. A done marker missing from the program no longer counts as deleted there. When a pull leaves out done markers, the preview, or the message without one, says how many stay in PostPin only
- The plugins' sync preview can filter the markers: by category (one or several) and by open or done. Only the markers in the filter are synced; the others stay as they are on both sides and keep their sync state, so a later sync without filter carries on as before. A marker counts as in the filter when it is on either side, so one moved from "VFX" to "Sound" in the program still reaches PostPin with the filter "VFX". "Match" then makes the target like the source within the filter only, and the message after the sync says how many changed markers the filter left out. The filter stays set until the plugin closes. The preview keeps one height and always shows every option, the modes and the filter; what changes nothing right now is greyed out and says why

## 0.10.0

### Minor Changes

- Vertical video is reviewed upright: phone videos are turned by their rotation, vertical exports get a review layout with the video on the left and markers and timeline beside it (switch with the layout button in the header or L, remembered separately for vertical and landscape video), and export lists, seek previews and shot thumbnails show them in portrait. Exports uploaded before get their previews rendered again. Video qualities are named by the short side, so a 1080x1920 rendition is 1080p. For checking Reels, the player draws Instagram's or TikTok's UI over vertical video (Safe zone in the player settings, or S): the picture sits in a 9:16 phone screen as the app would show it, with the suggested buttons, caption and tab bar and the safe zone outlined

### Patch Changes

- Markers can be exported as an EDL of timeline markers for DaVinci Resolve (in the Media Pool: right-click the timeline → Timelines → Import → Timeline Markers from EDL), which lands them in the timeline the editor already works in, at its timecode. Each marker takes the Resolve color closest to its category, the same one the Resolve plugin picks, and its name carries category, title and description, since such an EDL has no notes. The export dialog groups its formats: a list to read (PDF, Excel, CSV) and files for the NLE (EDL, SRT, WebVTT)

## 0.9.1

No changes in this release.

## 0.9.0

### Minor Changes

- Markers can be closed as done with the circle in front of their title, one by one or for all selected markers at once, and opened again. Closed markers are hidden in the review until the archive button shows them; a reply from someone else opens a closed marker again (if they may reopen it). Reviewers close their own markers, members and above everyone's, share guests their own. Closing works with undo and redo, and marker exports (PDF, Excel, CSV) have a status column. The plugins sync closed markers as a "#Done" tag in the marker's first line: type it in the NLE to close a marker, remove it to reopen one. That makes "Done" a name no category can have anymore. A click on a marker in the list now selects and opens it without moving the playhead (the locate button or ⌥-click jumps there), the marker editor and the batch panel fold away with E, and the batch panel expands or collapses the selected markers. The list marks where the playhead is in red (the range it's in, or the last marker it passed) and scrolls along while playing, unless you just scrolled it yourself

### Patch Changes

- PostPin Desktop connects to EffectCraft: pull and push composition markers, render and upload the active composition, and render to disk with EffectCraft's output module templates. The review timeline shows each rendered layer as a track. PostPin starts EffectCraft with remote control, so quit EffectCraft first if it's already open

## 0.8.0

### Patch Changes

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
- feat(plugins): "Additionally render to disk" in the Resolve plugin now renders the timeline with a chosen preset into a folder while the export uploads; the marker buttons show which way the markers go (editing app ⇄ PostPin) with a marker animation while syncing, and disabled actions explain why they can't run yet

### Patch Changes

- fix: improved error and offline handling
- feat: new tutorial "Using the plugin". Right after a plugin is connected, and once an export with markers exists, it walks through the plugin's panel on screenshots of it, brings the markers into DaVinci Resolve, Premiere Pro or Pro Tools and sends a new one back, and notices both syncs by itself. Accounts that signed in a plugin before get it marked as completed. In the plugins, a sync to PostPin now says "Synced to PostPin" like the other direction.
- feat: the plugins are for members and up – a reviewer can't sign a plugin in any more (the device page says why), the plugin API refuses reviewers, and the plugins show "The plugin needs the Member role" instead of an error
