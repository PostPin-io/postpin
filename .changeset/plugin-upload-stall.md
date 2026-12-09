---
"@postpin-io/plugin-electron": patch
---

An upload from the plugin or PostPin Desktop no longer hangs for a quarter of an hour when the connection to the storage stops answering: a part that moves nothing for a minute starts over, up to five times
