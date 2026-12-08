---
"@postpin-io/worker": minor
"@postpin-io/postpin": minor
---

Seek previews are sharper and show up at once, even over a slow connection: the sprites now come in two sizes. Small ones are loaded ahead when the review opens and show immediately, the sharp ones (320 px, crisp on HiDPI screens and phones) replace them as soon as they have loaded. The stand-in during a slow seek works the same way. Existing exports get their sprites rendered again after the update; until then the old ones keep working
