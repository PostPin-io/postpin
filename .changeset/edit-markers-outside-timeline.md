---
"@postpin-io/postpin": patch
---

Fixed: markers a plugin synced from beyond the end of the render (or before its start) could no longer be renamed or moved to another category in the browser ("Marker outside the timeline"). Only moving or resizing a marker is checked against the timeline now, in the marker editor and in the batch panel
