---
"@postpin-io/shared": patch
"@postpin-io/worker": patch
"@postpin-io/deploy": patch
---

Works with S3 providers that allow only 1000 parts per multipart upload, like Scaleway: uploads larger than 32 GiB get bigger parts, and the worker uploads proxies in 32 MiB parts instead of 5 MiB. `compose.yml` now takes `S3_ENDPOINT` from `.env` and only falls back to the bundled rustfs
