---
"@postpin-io/plugin-core": minor
"@postpin-io/plugin-electron": minor
"@postpin-io/desktop": minor
---

A PostPin category named after the program and one of its colours or categories ("Resolve Green", "Baselight VFX") now always gets exactly that one when syncing to the program, matched by name without case, instead of the colour nearest to its colour in PostPin, which could pick a similar one and write the category into the marker as a tag. Baselight adds a category it doesn't have yet: syncing "Baselight VFX" to a scene without "VFX" creates the mark category "VFX" in PostPin's colour, and the marks go into it instead of carrying "#Baselight VFX" in their note. A name the scene already uses, also for a strip category, is never overwritten; a category that couldn't be added stays a tag, with a warning
