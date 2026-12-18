---
"@postpin-io/desktop": patch
---

Baselight uploads come out in the grade's colours. The render for the upload took the colour space of the scene's first deliverable, which is the working space (T-Log) unless one is set, so the export looked flat and grey. It now renders in Web Video Rec.709 (Rec.1886 in Baselight versions without it) and tags the movie as BT.709. A deliverable already set to Rec.1886, Web Video or sRGB keeps its colour space.

To choose for yourself, add a deliverable named "PostPin" in Baselight's Render view: the upload then renders with its format, colour space, burn-ins and mask, only as an H.264 movie. It can stay disabled, so the scene's own renders leave it out.
