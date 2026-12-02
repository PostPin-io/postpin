---
"@postpin-io/plugin-core": minor
---

The plugins' sync preview can filter the markers: by category (one or several) and by open or done. Only the markers in the filter are synced; the others stay as they are on both sides and keep their sync state, so a later sync without filter carries on as before. A marker counts as in the filter when it is on either side, so one moved from "VFX" to "Sound" in the program still reaches PostPin with the filter "VFX". "Match" then makes the target like the source within the filter only, and the message after the sync says how many changed markers the filter left out. The filter stays set until the plugin closes. The preview keeps one height and always shows every option, the modes and the filter; what changes nothing right now is greyed out and says why
