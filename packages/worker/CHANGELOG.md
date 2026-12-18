# @postpin-io/worker

## 0.13.0

No changes in this release.

## 0.12.1

### Patch Changes

- **HTTPS storage** works again on the Linux server worker. FFmpeg and FFprobe now use the system's trusted certificates when reading videos.

## 0.12.0

### Minor Changes

- Remote workers: other machines can process uploads instead of the server, which is much faster on a server without much CPU. Run the worker image with `POSTPIN_WORKER_KEY`, the new `postpin-worker` program for macOS, Windows and Linux (it uses the machine's hardware encoder and updates itself), or turn it on in PostPin Desktop. The image and the Linux program encode on NVIDIA (NVENC), AMD and Intel (VAAPI) graphics cards. Worker keys are created under Admin → Workers for the whole instance or under an organization's Settings → Workers for its own uploads. An organization's own workers come first; when none is online or none takes an upload within `REMOTE_WORKER_TIMEOUT` (120 seconds), the server processes it
- On Windows, the `postpin-worker` program and PostPin Desktop also encode the review versions on AMD (AMF) and Intel (Quick Sync) graphics, not only on NVIDIA. A worker tries each encoder with the options the review versions need when it starts, so one its driver can't handle falls back to the next or to x264.

## 0.11.0

### Patch Changes

- Processing a video survives a short outage of the storage or of the DNS: the worker keeps the storage's addresses and uses them while the DNS doesn't answer, ffmpeg connects again instead of giving up, and each processing step is tried up to three times. In the administration, Retry on a failed processing step runs the video's whole processing again, which also gets the steps that waited for it going, and the job list opens on the active jobs

## 0.10.0

### Minor Changes

- Vertical video is reviewed upright: phone videos are turned by their rotation, vertical exports get a review layout with the video on the left and markers and timeline beside it (switch with the layout button in the header or L, remembered separately for vertical and landscape video), and export lists, seek previews and shot thumbnails show them in portrait. Exports uploaded before get their previews rendered again. Video qualities are named by the short side, so a 1080x1920 rendition is 1080p. For checking Reels, the player draws Instagram's or TikTok's UI over vertical video (Safe zone in the player settings, or S): the picture sits in a 9:16 phone screen as the app would show it, with the suggested buttons, caption and tab bar and the safe zone outlined

## 0.9.1

No changes in this release.

## 0.9.0

### Minor Changes

- The worker runs data migrations when it starts: changes to the data that need code, not only SQL. Each runs once, however many workers start; a failed one stores its error in `data_migration` and runs again on the next start. The first one computes the blurhashes of the thumbnails and shot thumbnails from before, from their images in the bucket
- Thumbnails show a blurred preview of their picture while they load (blurhash): in the project, timeline and export lists, the shot grid and as the player's poster. The worker computes it from the frame it renders the image from; thumbnails from before have none and load as before

### Patch Changes

- Works with S3 providers that allow only 1000 parts per multipart upload, like Scaleway: uploads larger than 32 GiB get bigger parts, and the worker uploads proxies in 32 MiB parts instead of 5 MiB. `compose.yml` now takes `S3_ENDPOINT` from `.env` and only falls back to the bundled rustfs

## 0.8.0

### Minor Changes

- The shot grid has an overview of the whole export below it: the movie barcode with a frame around the shots in view. Drag the frame or click beside it to jump through the shots, drag its edges to see more or fewer at once. A search field filters the shots by name and picks out the matches in the overview. Tiles never get taller than the grid, so a whole shot is always in sight, and big tiles load a sharper image. The movie barcode moved out of the marker panel. Exports processed before this have only the small images until their shot thumbnails are rendered again

## 0.7.0

No changes in this release.

## 0.6.1

No changes in this release.

## 0.6.0

### Minor Changes

- feat: live markers – marker, response and category changes from other reviewers and tabs appear without reloading

## 0.3.0

### Minor Changes

- **4K review versions**: Exports from 4K sources get a 2160p version, and no version is larger than the original.
- **Review versions from the plugins**: The plugins now encode the review versions themselves. The server checks each one and encodes it again when it doesn't meet the requirements.
- **Cuts and markers from EDL and XML**: Reads cuts and markers from uploaded EDL and FCPXML files.

## 0.2.1

### Patch Changes

- **Cut detection for browser uploads**: Detects the cuts in exports uploaded in the browser, with an adjustable sensitivity.

## 0.2.0

### Minor Changes

- **Faster processing**: All review versions (1080p, 720p, 480p) are encoded in a single pass over the original, so exports are ready sooner.

## 0.1.0

### Minor Changes

- **First release**: Turns uploaded exports into streamable review versions and creates seek previews, the movie barcode and a thumbnail per shot.
