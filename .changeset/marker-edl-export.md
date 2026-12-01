---
"@postpin-io/postpin": minor
"@postpin-io/shared": patch
"@postpin-io/plugin-core": patch
---

Markers can be exported as an EDL of timeline markers for DaVinci Resolve (in the Media Pool: right-click the timeline → Timelines → Import → Timeline Markers from EDL), which lands them in the timeline the editor already works in, at its timecode. Each marker takes the Resolve color closest to its category, the same one the Resolve plugin picks, and its name carries category, title and description, since such an EDL has no notes. The export dialog groups its formats: a list to read (PDF, Excel, CSV) and files for the NLE (EDL, SRT, WebVTT)
