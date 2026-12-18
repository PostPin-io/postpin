# @postpin-io/shared

## 0.13.0

No changes in this release.

## 0.12.1

No changes in this release.

## 0.12.0

### Patch Changes

- Processing a video survives a storage or DNS outage of several minutes: a failed step is tried five times instead of three, waiting 1, 2, 4 and 8 minutes in between
- The encoding progress of the review versions in the plugin and PostPin Desktop reaches 100% when ffmpeg is done, instead of stopping at 99%

## 0.11.0

No changes in this release.

## 0.10.0

### Minor Changes

- Making a marker a range asks for its length in seconds (2, 1.5 or 1,5), remembered for the next one, instead of always making it one second long
- Markers can be exported as subtitles, SRT or WebVTT, from the marker export. Every marker becomes a subtitle with its category, title and description (a marker with neither shows its category), timed from 00:00:00 of the video whatever timecode the timeline starts at: point markers for a second, ranges from their in to their out. Markers outside the video are left out, overlapping markers stay overlapping, and an exported file imported again as markers lands on the same frames, in the same categories, with the same titles and descriptions
- Subtitles (SRT or WebVTT) can be imported from the ⋯ menu of the player, in two ways. As subtitles, they are shown over the video and switched on and off in the player settings, for everyone who watches the export, share guests too; members and above add and remove them. As markers, every subtitle becomes a marker at its start, or from its in to its out if chosen, in the category a "[Category]" before its text names (as the marker export writes it), else in a Subtitles category. Subtitles that start at 0:00 land at the start of the timeline, importing the same file again as markers adds nothing twice, and files in Windows-1252 keep their umlauts. It works for web uploads and plugin exports
- Vertical video is reviewed upright: phone videos are turned by their rotation, vertical exports get a review layout with the video on the left and markers and timeline beside it (switch with the layout button in the header or L, remembered separately for vertical and landscape video), and export lists, seek previews and shot thumbnails show them in portrait. Exports uploaded before get their previews rendered again. Video qualities are named by the short side, so a 1080x1920 rendition is 1080p. For checking Reels, the player draws Instagram's or TikTok's UI over vertical video (Safe zone in the player settings, or S): the picture sits in a 9:16 phone screen as the app would show it, with the suggested buttons, caption and tab bar and the safe zone outlined

### Patch Changes

- Markers can be exported as an EDL of timeline markers for DaVinci Resolve (in the Media Pool: right-click the timeline → Timelines → Import → Timeline Markers from EDL), which lands them in the timeline the editor already works in, at its timecode. Each marker takes the Resolve color closest to its category, the same one the Resolve plugin picks, and its name carries category, title and description, since such an EDL has no notes. The export dialog groups its formats: a list to read (PDF, Excel, CSV) and files for the NLE (EDL, SRT, WebVTT)

## 0.9.1

No changes in this release.

## 0.9.0

### Minor Changes

- The worker runs data migrations when it starts: changes to the data that need code, not only SQL. Each runs once, however many workers start; a failed one stores its error in `data_migration` and runs again on the next start. The first one computes the blurhashes of the thumbnails and shot thumbnails from before, from their images in the bucket
- Thumbnails show a blurred preview of their picture while they load (blurhash): in the project, timeline and export lists, the shot grid and as the player's poster. The worker computes it from the frame it renders the image from; thumbnails from before have none and load as before

### Patch Changes

- Works with S3 providers that allow only 1000 parts per multipart upload, like Scaleway: uploads larger than 32 GiB get bigger parts, and the worker uploads proxies in 32 MiB parts instead of 5 MiB. `compose.yml` now takes `S3_ENDPOINT` from `.env` and only falls back to the bundled rustfs

## 0.8.0

No changes in this release.

## 0.7.0

### Patch Changes

- feat: all e-mails (invitation, share link, e-mail verification, password reset, account deletion, SMTP test) are now HTML mails in the PostPin look with the logo, one button and a plain-text part; they say how long their link works and why you got them

## 0.6.1

No changes in this release.

## 0.6.0

### Minor Changes

- feat: tours start from a guide button next to their feature, a tour that explains PostPin Guides starts on its own, and guides can be switched off on the PostPin Guides page, whose rows are now compact with a "Not completed" filter
- feat: live markers – marker, response and category changes from other reviewers and tabs appear without reloading
- feat: pointers – arrows and boxes on the picture that show what a marker is about
- feat: smarter marker sync in the plugins. A sync now only transfers what changed since the last one, keeps changes made on the other side, and shows a preview first: new and changed markers on the left, deleted ones on the right, sorted by timecode. "Add & update" never deletes anything, "Match" makes the other side exactly the same, and single markers can be left out with a click. Markers deleted in PostPin no longer come back with the next sync.
  Every sync and "Clear all markers" backs up the markers first; the new History in the plugin undoes any of them.
  Exports uploaded in the browser that start at another timecode than the timeline (e.g. 00:00:00:00 instead of 01:00:00:00) now land on the right frames. In DaVinci Resolve, a marker whose frame is already taken goes on the next free frame instead of failing, and markers that couldn't be written are listed with the reason.
  The plugins need the new server version (API version 2).
- feat: new tutorial "Using the plugin". Right after a plugin is connected, and once an export with markers exists, it walks through the plugin's panel on screenshots of it, brings the markers into DaVinci Resolve, Premiere Pro or Pro Tools and sends a new one back, and notices both syncs by itself. Accounts that signed in a plugin before get it marked as completed. In the plugins, a sync to PostPin now says "Synced to PostPin" like the other direction.
- feat: PostPin Guides – the "Your first upload" tutorial for new accounts (from creating the organization to the first export), a share links tour on the review page, and a PostPin Guides page in the account menu to start them again
- refactor: remove the getting started tutorial (welcome page, review and sharing tours) to make room for PostPin Guides; new accounts now start on the dashboard
- feat: screening guests follow the presenter – while a screening runs, guests have no video and their playhead stays in sync with the screen; once it ends, the link works like a normal share link (all qualities, own playhead) until the screening is started again
- feat: guests are sent away as soon as their share link is deleted or expires, instead of only with their next request
- feat: sign in with Google, Microsoft, GitHub, Apple or your own OIDC provider, with passkeys, and protect your password with two-factor authentication. Enter submits the login and sign-up forms.

### Patch Changes

- fix: a timeline imported from a wrong EDL or FCPXML can be replaced with detected cuts again; imported markers stay
