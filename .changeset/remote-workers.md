---
"@postpin-io/worker": minor
---

Remote workers: other machines can process uploads instead of the server, which is much faster on a server without much CPU. Run the worker image with `POSTPIN_WORKER_KEY`, the new `postpin-worker` program for macOS, Windows and Linux (it uses the machine's hardware encoder and updates itself), or turn it on in PostPin Desktop. The image and the Linux program encode on NVIDIA (NVENC), AMD and Intel (VAAPI) graphics cards. Worker keys are created under Admin → Workers for the whole instance or under an organization's Settings → Workers for its own uploads. An organization's own workers come first; when none is online or none takes an upload within `REMOTE_WORKER_TIMEOUT` (120 seconds), the server processes it
