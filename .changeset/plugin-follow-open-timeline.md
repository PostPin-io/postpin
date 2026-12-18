---
"@postpin-io/plugin-core": patch
"@postpin-io/premiere-plugin": patch
"@postpin-io/resolve-plugin": patch
"@postpin-io/aftereffects-plugin": patch
"@postpin-io/desktop": patch
---

The plugins follow the timeline open in the program: when another one is opened there, the panel switches to it as soon as it gets the focus back, with that timeline's destinations, instead of showing the old one until it was restarted. Render & Upload, the marker sync, Delete all markers and Undo check the open timeline first: if it isn't the one the panel shows, they stop before reading or writing anything, say which timeline is open now, and the panel switches to it. Before, they could send the markers or the render of the newly opened timeline to the old timeline's export.
