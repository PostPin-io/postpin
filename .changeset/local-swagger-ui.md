---
"@postpin-io/postpin": patch
---

The API docs at /api/v1/docs serve Swagger UI from PostPin itself instead of loading it from cdnjs, and no longer ask validator.swagger.io to check the spec, so the page makes no requests to third parties
