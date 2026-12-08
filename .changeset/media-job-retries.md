---
"@postpin-io/postpin": patch
"@postpin-io/worker": patch
---

Processing a video survives a short outage of the storage or of the DNS: the worker keeps the storage's addresses and uses them while the DNS doesn't answer, ffmpeg connects again instead of giving up, and each processing step is tried up to three times. In the administration, Retry on a failed processing step runs the video's whole processing again, which also gets the steps that waited for it going, and the job list opens on the active jobs
