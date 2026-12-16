---
"@postpin-io/resolve-plugin": patch
---

DaVinci Resolve: markers are read on their real frames again. Resolve can report marker frames one frame low, and the plugin's check for it could be fooled, so a sync, a backup or an undo could move markers one frame early. The plugin now checks by writing, which Resolve does on the real frames.
