---
"@postpin-io/worker": minor
"@postpin-io/shared": minor
---

The worker runs data migrations when it starts: changes to the data that need code, not only SQL. Each runs once, however many workers start; a failed one stores its error in `data_migration` and runs again on the next start. The first one computes the blurhashes of the thumbnails and shot thumbnails from before, from their images in the bucket
