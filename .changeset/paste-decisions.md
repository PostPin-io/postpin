---
"@postpin-io/postpin": minor
---

Pasting markers asks instead of failing when they don't fit on the video. Markers that would land after the end can be put at the end or left out. Markers whose range starts in the video but runs past its end are asked about separately: cut them off at the end or leave them out. Markers left out of a cut stay where they were and stay cut, so they can still be pasted elsewhere. Pasting from a video at another frame rate asks whether the markers land at the same moments or on the same frame numbers. Each question shows a small sketch of what happens to the markers.
