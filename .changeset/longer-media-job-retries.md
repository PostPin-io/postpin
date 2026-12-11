---
"@postpin-io/shared": patch
---

Processing a video survives a storage or DNS outage of several minutes: a failed step is tried five times instead of three, waiting 1, 2, 4 and 8 minutes in between
