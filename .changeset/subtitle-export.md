---
"@postpin-io/postpin": minor
"@postpin-io/shared": minor
---

Markers can be exported as subtitles, SRT or WebVTT, from the marker export. Every marker becomes a subtitle with its category, title and description (a marker with neither shows its category), timed from 00:00:00 of the video whatever timecode the timeline starts at: point markers for a second, ranges from their in to their out. Markers outside the video are left out, overlapping markers stay overlapping, and an exported file imported again as markers lands on the same frames, in the same categories, with the same titles and descriptions
