---
"@postpin-io/worker": minor
---

On Windows, the `postpin-worker` program and PostPin Desktop also encode the review versions on AMD (AMF) and Intel (Quick Sync) graphics, not only on NVIDIA. A worker tries each encoder with the options the review versions need when it starts, so one its driver can't handle falls back to the next or to x264.
