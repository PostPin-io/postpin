---
"@postpin-io/plugin-core": minor
"@postpin-io/postpin": minor
"@postpin-io/desktop": minor
---

The plugins have a new layout made for a docked panel: the program and its open timeline sit in one line at the top, Render & Upload and Markers are tabs (PostPin Desktop adds Upload files), and the main button stays at the bottom. The marker history opens from the ⟲ button at the top.

Markers shows both sides at once: your editing program on the left, PostPin on the right, one row per marker by timecode, with what's new, changed, done or deleted on each side. The arrows between them stage what moves across, the target shows the result dashed, and nothing changes until Apply. Send all and Get all take the new and changed markers of one side, a note below offers the deletions they left out, and the filter limits both. One Apply writes both directions with one backup, so the Undo right under its message takes it all back. The mini timeline and the filter stay in view while the rows scroll. A click on a marker moves the playhead there in DaVinci Resolve, Premiere Pro, After Effects, Pro Tools, REAPER and Baselight, and a PostPin marker can be opened in the browser or ticked off right in the plugin. The plugin tutorial in the web app shows the new panel.

A link to a review page with `?marker=<id>` selects that marker and pauses on it.
