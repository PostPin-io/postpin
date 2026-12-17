---
"@postpin-io/postpin": minor
"@postpin-io/plugin-core": minor
"@postpin-io/premiere-plugin": minor
"@postpin-io/resolve-plugin": minor
"@postpin-io/aftereffects-plugin": minor
"@postpin-io/desktop": minor
---

An upload from a plugin or PostPin Desktop shows on the website while it runs, instead of "Upload incomplete": the export list and the review say what holds it up (uploading, encoding proxies, uploading proxies, finishing), how far it is, the size and speed, and which program uploads. When the program goes quiet for a minute, the upload shows as stalled, with how long it has been silent. Guests see the progress, but not the program. The plugins report to the new `PUT …/exports/{exportId}/upload-progress` every two seconds; an older server without it is simply not asked again.
