# @postpin-io/postpin

## 0.13.0

### Minor Changes

- Access is set per project, timeline and export: their Access dialog lists everyone in one list with what they may do there (Manager, Editor, Reviewer or Viewer), who sees only some items inside, and pending invitations, and its search field adds colleagues or invites new addresses by e-mail. Access to a whole project or timeline can be limited to some timelines or exports in it, and access that comes from further up can be changed or taken out for one place only. Share links move to a dialog of their own.

  The organization role only says Owner, Admin or Member, and starting projects is a switch per member ("Can create projects"). Organization reviewers become members with Reviewer access, so nobody gains or loses a right. Viewers only watch, and the plugins need Editor or Manager on a project or timeline, or the right to create projects. The members page shows each member's access as a tree by project, sorts by any column, and lowering your own role or access always asks first: only an admin or owner can give it back.

- History now shows uploads alongside marker actions. Select an upload to open its export in the browser. Open an action to see all its markers or click a count to see just the new, changed or deleted ones. Changed fields show their previous and new values. Older backups still show their counts when individual changes aren't available. Restoring a backup always covers the entire affected side or sides, even with a filter active.
- The marker list on the review page is a table with columns you pick: Timecode, Duration, Shared, Author, Responses, Category, Created, Updated and Closed (when a marker was closed), from the button at the end of the headings or a right-click on them. The same menu sets the row size with four icons: small for many markers at once, medium, large with a line of the description under the title, or extra large with two. Share links start at large, the team at medium. A click on a heading sorts by it, again the other way round: by title, category, responses or when markers were closed too, and markers alike stay in timeline order. A chevron marks the sorted column, like in the other tables. Columns that don't fit a narrow list drop out from the right and come back when it's wider. The rows are calmer: every other one a shade lighter, the category as a stroke on the left instead of a coloured card edge, the selected one lighter instead of outlined. The playhead no longer outlines a marker in red: a thin line stands between the rows where it is, and the timecode of the marker it's on turns red, or without the Timecode column a small red flag marks it. On phones the markers are rows instead of cards too: the title, under it the category and who wrote it when it wasn't you, and a chevron that opens the marker. The playhead line shows there as well, and the sort button says what the list is sorted by.
- On phones a marker opens to be read first instead of straight in the editor: the category, the timecode, who wrote it and when, the title and the description, then the responses like a chat, oldest first. The reply field stays at the bottom of the screen, and a sent response scrolls into view right above it. The same circle as in the list sits in front of the title and closes the marker or opens it again. Edit in the top right corner, or a tap on the title, switches to the editor, and Done in the same corner goes back. Deleting a marker is in the editor only. While editing, swiping to the next marker is off, and swiping down goes back to reading instead of closing. A marker you just added still opens in the editor, ready for its title.
- Pasting markers asks instead of failing when they don't fit on the video. Markers that would land after the end can be put at the end or left out. Markers whose range starts in the video but runs past its end are asked about separately: cut them off at the end or leave them out. Markers left out of a cut stay where they were and stay cut, so they can still be pasted elsewhere. Pasting from a video at another frame rate asks whether the markers land at the same moments or on the same frame numbers. Each question shows a small sketch of what happens to the markers.
- The plugins have a new layout made for a docked panel: the program and its open timeline sit in one line at the top, Render & Upload and Markers are tabs (PostPin Desktop adds Upload files), and the main button stays at the bottom. The marker history opens from the ⟲ button at the top.

  Markers shows both sides at once: your editing program on the left, PostPin on the right, one row per marker by timecode, with what's new, changed, done or deleted on each side. The arrows between them stage what moves across, the target shows the result dashed, and nothing changes until Apply. Send all and Get all take the new and changed markers of one side, a note below offers the deletions they left out, and the filter limits both. One Apply writes both directions with one backup, so the Undo right under its message takes it all back. The mini timeline and the filter stay in view while the rows scroll. A click on a marker moves the playhead there in DaVinci Resolve, Premiere Pro, After Effects, Pro Tools, REAPER and Baselight, and a PostPin marker can be opened in the browser or ticked off right in the plugin. The plugin tutorial in the web app shows the new panel.

  A link to a review page with `?marker=<id>` selects that marker and pauses on it.

- An upload from a plugin or PostPin Desktop shows on the website while it runs, instead of "Upload incomplete": the export list and the review say what holds it up (uploading, encoding proxies, uploading proxies, finishing), how far it is, the size and speed, and which program uploads. When the program goes quiet for a minute, the upload shows as stalled, with how long it has been silent. Guests see the progress, but not the program. The plugins report to the new `PUT …/exports/{exportId}/upload-progress` every two seconds; an older server without it is simply not asked again.

### Patch Changes

- The breadcrumbs in the header follow the page again after switching the organization or while an upload finishes: they could stay on the previous project until a reload
- A click on the timeline while the video plays no longer freezes the picture: a blurred preview frame could stay over the video while it played on with sound, and the playhead stood still

## 0.12.1

### Patch Changes

- **Unfinished exports** now show the upload status when you open them before the timeline is available. Returning to the export list also avoids a request with a missing export ID.

## 0.12.0

### Minor Changes

- Markers in the list have an arrow at their left edge: it opens and closes them with one click, whether they are selected or not. It shows on hover, on the selected marker and on open ones, so the list stays calm. A click on the selected marker still opens and closes it, and a double-click now switches it once instead of opening and closing it again.
- Organizations decide under Settings → Workers whether the editor plugins and PostPin Desktop encode the review versions, and whether members may offer their PostPin Desktop as a worker
- A share link can expire on a day of your choice: the calendar button next to 24h, 7d, 30d and infinitely opens a date picker, and the link works until the end of the picked day in your time zone, at most a year ahead. The button then shows the day; a click on it picks another. A picked day also renews an expired link

### Patch Changes

- The reply field in the marker editor no longer spills out of its card when the editor is dragged small: like the description, it fills the free room and shrinks down to about two lines, and the editor scrolls below that
- "Shared with guests" is picked in the marker list's filter, above the categories, instead of the ⋯ menu: every filter is in one place, next to the chips that show and remove them. The filter button now just says "Filter".

## 0.11.0

### Minor Changes

- PostPin Desktop runs on Linux: as an AppImage, a .deb and an .rpm for x64, with its own ffmpeg built for Linux. There it works with REAPER, Baselight and FilmCraft, the programs that have a Linux version. Everywhere, PostPin Desktop only offers the programs that run on the computer's system, so Baselight no longer shows up on Windows. The install tutorial offers Linux for these programs and explains the AppImage and the packages.
- A bar under the marker list's header picks the categories to filter for and shows the active filters as chips, each with an × to remove it; the funnel at its end clears all filters, the search included. The category choice moved there from the list's menu. Fixed: the category filter was the same for every project, so one picked in another project, or a category deleted since, hid all markers without anything showing why. It is now remembered per project and only counts categories the project has; a share link filters no categories. Filters picked before this version are reset once
- The review player now plays with Omakase Player: paused, a seek lands exactly on the frame it goes to, as the player checks the frame on screen and corrects it, and the playhead follows every frame while playing. Around the picture the page shows through as before, instead of a black box
- An open marker in the list reads calmer: its whole title over the card's width, author and date below it with the category, description and responses in the same column, and only the timecode, Share and Reply at the bottom. When the marker was edited is in the date's tooltip. A marker without a name shows the first line of its description, or "Untitled". Categories in the list have a colored border instead of a filled badge.
- Seek previews moved from the timeline's ruler to the player's scrub bar: hovering it shows the frame a click lands on with its timecode, so they also work in fullscreen and in share links without a timeline. While a seek still waits for the network, the player shows a soft preview of the target frame with a small spinner instead of the old frame
- G switches between the video and the shot grid, like the button in the menu bar, and is listed among the shortcuts; on phones, share links and in fullscreen, where there is no shot grid, the key does nothing. Fixed: searches missed names with umlauts that were stored in the other Unicode form, as macOS writes file names and with them many export names, so "gefühl" didn't find "Spitzengefühl". Every search now compares both in the same form: projects, timelines, exports, markers, categories and adding people. Fixed: a double-click on a marker in the list opened it and also selected the word under the mouse
- Markers can be shared with the guests of an export's share links: Share next to Reply in an open marker (closed, a globe marks a shared one), the batch panel and, on phones, the marker card show it to them or stop it, and "Shared with guests" in the list's menu shows only the shared ones. Guests find shared markers among their own, marked "Team", and can reply to both. Replies on markers guests see go to them unless "Internal" is picked; internal notes stay yellow with a lock, and everything written before stays internal, as does the conversation of a marker copied or cut into another export. Everyone can delete their own responses. A guest's reply opens a closed marker again. Sharing and replying to guests need the Member role, like share links; screenings show no shared markers.
- "Updated" in the lists of projects, timelines and exports is now the last change to it or to anything in it: a new or edited marker, a reply, a finished upload, a rename. Before, a project only counted as updated when it was renamed, and syncing or processing changed the date without anything changing. Tables show the day and time ("Today, 14:32", "28 Nov, 10:00"), cards how long ago ("5 h"), the tooltip the exact moment, and "Updated" comes before "Created". The plugins list the projects and timelines changed last first. Markers show when they were last changed ("Updated 5 h") next to when they were made.

### Patch Changes

- Fixed: markers a plugin synced from beyond the end of the render (or before its start) could no longer be renamed or moved to another category in the browser ("Marker outside the timeline"). Only moving or resizing a marker is checked against the timeline now, in the marker editor and in the batch panel
- The API docs at /api/v1/docs serve Swagger UI from PostPin itself instead of loading it from cdnjs, and no longer ask validator.swagger.io to check the spec, so the page makes no requests to third parties
- Processing a video survives a short outage of the storage or of the DNS: the worker keeps the storage's addresses and uses them while the DNS doesn't answer, ffmpeg connects again instead of giving up, and each processing step is tried up to three times. In the administration, Retry on a failed processing step runs the video's whole processing again, which also gets the steps that waited for it going, and the job list opens on the active jobs
- Guests on a share link can switch between system, light and dark theme: a button in the header of the share page opens the choice, its icon shows the current one. The choice is remembered in the browser, like the switch in the account menu

## 0.10.0

### Minor Changes

- New plugin for After Effects (Beta) 27.1 and newer: render and upload the active composition, through the Render Queue or Media Encoder, and sync PostPin's markers with its composition markers. Render to disk with any output module template. Its install tutorial and download are in the web app.
- Markers can be exported as an EDL of timeline markers for DaVinci Resolve (in the Media Pool: right-click the timeline → Timelines → Import → Timeline Markers from EDL), which lands them in the timeline the editor already works in, at its timecode. Each marker takes the Resolve color closest to its category, the same one the Resolve plugin picks, and its name carries category, title and description, since such an EDL has no notes. The export dialog groups its formats: a list to read (PDF, Excel, CSV) and files for the NLE (EDL, SRT, WebVTT)
- The player's menu bar is tidier: volume, quality and the safe zones moved into a settings popover behind the gear, the cut sensitivity and the imports (timeline, markers) into a ⋯ menu. Settings that don't apply right now stay visible, greyed out with the reason
- Making a marker a range asks for its length in seconds (2, 1.5 or 1,5), remembered for the next one, instead of always making it one second long
- Markers can be exported as subtitles, SRT or WebVTT, from the marker export. Every marker becomes a subtitle with its category, title and description (a marker with neither shows its category), timed from 00:00:00 of the video whatever timecode the timeline starts at: point markers for a second, ranges from their in to their out. Markers outside the video are left out, overlapping markers stay overlapping, and an exported file imported again as markers lands on the same frames, in the same categories, with the same titles and descriptions
- Subtitles (SRT or WebVTT) can be imported from the ⋯ menu of the player, in two ways. As subtitles, they are shown over the video and switched on and off in the player settings, for everyone who watches the export, share guests too; members and above add and remove them. As markers, every subtitle becomes a marker at its start, or from its in to its out if chosen, in the category a "[Category]" before its text names (as the marker export writes it), else in a Subtitles category. Subtitles that start at 0:00 land at the start of the timeline, importing the same file again as markers adds nothing twice, and files in Windows-1252 keep their umlauts. It works for web uploads and plugin exports
- Vertical video on a phone held upright fills the screen: the header, the marker at the playhead, a slim scrub bar with the markers on it and a column of buttons where the apps have theirs (add marker, add marker with note, markers, settings, fullscreen) float over the picture and fade while it plays. A tap on the picture plays and pauses. The markers are drawn up from the bottom as a sheet, half or full height, while the video keeps playing above it. The safe-zone overlay shows only the safe area there, since the layout's own buttons stand where the app's would
- Vertical video is reviewed upright: phone videos are turned by their rotation, vertical exports get a review layout with the video on the left and markers and timeline beside it (switch with the layout button in the header or L, remembered separately for vertical and landscape video), and export lists, seek previews and shot thumbnails show them in portrait. Exports uploaded before get their previews rendered again. Video qualities are named by the short side, so a 1080x1920 rendition is 1080p. For checking Reels, the player draws Instagram's or TikTok's UI over vertical video (Safe zone in the player settings, or S): the picture sits in a 9:16 phone screen as the app would show it, with the suggested buttons, caption and tab bar and the safe zone outlined

### Patch Changes

- Baselight in the web app: the landing page lists it among the supported editors, the plugin question offers it, and the PostPin Desktop install tutorial has a Baselight variant
- REAPER is listed among the supported editors on the landing page, in the plugin question and in the PostPin Desktop install tutorial, with its own setup steps
- Fixed: a marker added at the very end of the video, after it played through, was refused; it now lands on the last frame. Range markers made by share guests keep their length instead of becoming point markers. The category editor opens faster, as it loads categories and presets at once, and the filter field on the PostPin Guides page looks like the other inputs
- SoundCraft in the web app: the landing page lists it among the supported editors, the plugin question offers it, and the PostPin Desktop install tutorial has a SoundCraft variant

## 0.9.1

### Patch Changes

- Pages with thumbnails (such as the dashboard) failed with an error since 0.9.0, because the Docker image was missing the blurhash package

## 0.9.0

### Minor Changes

- Markers can be closed as done with the circle in front of their title, one by one or for all selected markers at once, and opened again. Closed markers are hidden in the review until the archive button shows them; a reply from someone else opens a closed marker again (if they may reopen it). Reviewers close their own markers, members and above everyone's, share guests their own. Closing works with undo and redo, and marker exports (PDF, Excel, CSV) have a status column. The plugins sync closed markers as a "#Done" tag in the marker's first line: type it in the NLE to close a marker, remove it to reopen one. That makes "Done" a name no category can have anymore. A click on a marker in the list now selects and opens it without moving the playhead (the locate button or ⌥-click jumps there), the marker editor and the batch panel fold away with E, and the batch panel expands or collapses the selected markers. The list marks where the playhead is in red (the range it's in, or the last marker it passed) and scrolls along while playing, unless you just scrolled it yourself
- **Search engines**: New `SEO_INDEXING` setting, off by default. Off, `/robots.txt` asks crawlers to stay away and every page is sent with `X-Robots-Tag: noindex`, so self-hosted instances stay out of search results. On (postpin.io), only the landing page may be indexed: it gets a sitemap at `/sitemap.xml`, a more descriptive title and structured data, while share links, the login and the app stay `noindex`. The earlier landing page versions under `/landing/1` to `/landing/4` are gone.
- Thumbnails show a blurred preview of their picture while they load (blurhash): in the project, timeline and export lists, the shot grid and as the player's poster. The worker computes it from the frame it renders the image from; thumbnails from before have none and load as before

### Patch Changes

- EffectCraft in the web app: the plugin question offers it, the PostPin Desktop install tutorial has an EffectCraft variant next to Pro Tools and FilmCraft, and the plugin tutorial knows EffectCraft from its syncs. The landing page lists EffectCraft among the supported editors
- The player dims the picture and shows a loading animation when a seek or jump takes longer than a moment, or when playback waits for data, so an old frame no longer looks like the new position

## 0.8.0

### Minor Changes

- A list of all keyboard shortcuts in the review, opened with ? or from the account menu. On Windows and Linux the shortcuts use Ctrl where the Mac uses ⌘
- Export markers as PDF, Excel or CSV from the markers panel menu, optionally with a thumbnail of each marker's frame and its pointers drawn on it
- Marker changes in the review can be undone and redone with ⌘Z and ⌘⇧Z (Ctrl+Z and Ctrl+Shift+Z or Ctrl+Y on Windows and Linux), across exports and windows. Copied markers can be pasted on another export, and share guests can copy and paste within their link's export. Selecting several markers opens a panel to change their category, move them by frames or a timecode, or delete them together
- The shot grid shows a shot at every cut on any video track, so an adjustment layer or a title over the whole timeline no longer hides the cuts underneath. A switch brings back one shot per clip on top. Exports with detected cuts only have the cuts
- The shot grid has an overview of the whole export below it: the movie barcode with a frame around the shots in view. Drag the frame or click beside it to jump through the shots, drag its edges to see more or fewer at once. A search field filters the shots by name and picks out the matches in the overview. Tiles never get taller than the grid, so a whole shot is always in sight, and big tiles load a sharper image. The movie barcode moved out of the marker panel. Exports processed before this have only the small images until their shot thumbnails are rendered again

### Patch Changes

- fix: reviewers can no longer add a category preset to a project. Adding a preset sets up the project's whole category list, so it now needs the member role, like saving one; reviewers don't see the presets button anymore. Creating single categories while reviewing still works for them.
- FilmCraft in the web app: the plugin question offers it, the PostPin Desktop install tutorial has a FilmCraft variant with a switch between Pro Tools and FilmCraft, and the plugin tutorial no longer calls FilmCraft Pro Tools. The landing page lists FilmCraft among the supported editors
- Marker PDFs show umlauts and accents that come in decomposed, as from macOS, instead of a gap after every letter. Typographic quotes, dashes, "›" and "…" no longer go missing, and emoji are left out
- The timeline follows the light and dark theme: track rows, clip borders and the progress bar use the theme colors

## 0.7.0

### Minor Changes

- feat: all e-mails (invitation, share link, e-mail verification, password reset, account deletion, SMTP test) are now HTML mails in the PostPin look with the logo, one button and a plain-text part; they say how long their link works and why you got them
- feat: two new tours under PostPin Guides. "Inviting your team" (admins and owners) explains the e-mail invitation, the roles and the invite links in the members settings. "Project access" (members and up) goes through the Invitations dialog of a project: adding people by name or e-mail, who has access, and the invite links.
- feat: sharing a project or timeline happens in one dialog, "Invitations", instead of separate "Invite to …" and "Manage access" dialogs. Its tabs: "Add people" (type a name to give an organization member access, or an e-mail address to invite someone new), "Invite links" and "Access" (people with access and pending invitations). Admins and owners open the same dialog for the whole organization with the new button next to the organization name in the header. Invite links look and work the same in this dialog and in the members settings: one row per role with an on/off switch, copy and "New link". Turning a link off or replacing it asks first. Turning a link back on now always gives a new URL, so a link that was switched off can't come back to life, and anyone allowed to invite may turn it on again.
- feat: on the first visit to a timeline's export list, members without a signed-in plugin are asked whether to install a plugin and pick DaVinci Resolve, Premiere Pro or Pro Tools, which starts its install tutorial; "No, thanks" skips them after one confirmation. The install tutorials now need the Member role, since reviewers can't sign in a plugin. The first-upload tutorial creates the first organization itself instead of the dashboard's plain dialog, and only shows the steps the user actually does. Fixed: after signing up, the first tutorial sometimes didn't start and "Get started" did nothing until a reload. The sign-in pages got a cleaner card with the logo, consistent headings and fields, and the email and password form now comes before SSO and passkeys.

### Patch Changes

- fix: starting a screening could crash the page ("can't access property guestCount") until a reload.

## 0.6.1

### Patch Changes

- Sign in with Apple works again: SvelteKit no longer rejects Apple's callback as a cross-site form submission.

## 0.6.0

### Minor Changes

- feat: tours start from a guide button next to their feature, a tour that explains PostPin Guides starts on its own, and guides can be switched off on the PostPin Guides page, whose rows are now compact with a "Not completed" filter
- feat: live markers – marker, response and category changes from other reviewers and tabs appear without reloading
- feat: timelines open their export list, with "Open latest" as a shortcut; export sizes moved into an "Info" menu item; projects, timelines and exports share one button and menu layout; "Share" is now reserved for share links, project and timeline access is "Invite to …"
- feat: pointers – arrows and boxes on the picture that show what a marker is about
- feat: smarter marker sync in the plugins. A sync now only transfers what changed since the last one, keeps changes made on the other side, and shows a preview first: new and changed markers on the left, deleted ones on the right, sorted by timecode. "Add & update" never deletes anything, "Match" makes the other side exactly the same, and single markers can be left out with a click. Markers deleted in PostPin no longer come back with the next sync.
  Every sync and "Clear all markers" backs up the markers first; the new History in the plugin undoes any of them.
  Exports uploaded in the browser that start at another timecode than the timeline (e.g. 00:00:00:00 instead of 01:00:00:00) now land on the right frames. In DaVinci Resolve, a marker whose frame is already taken goes on the next free frame instead of failing, and markers that couldn't be written are listed with the reason.
  The plugins need the new server version (API version 2).
- feat: a "Finding your way" tour from the dashboard through a project and a timeline to an export, with search, sort, views and the breadcrumbs; the PostPin Guides tour now also explains the PostPin Guides page
- feat: theme switcher
- feat: the plugins remember the chosen timeline and export for each timeline you work on, also after a restart. A new export can be named before Render & Upload (otherwise it's named after the timeline with date and time), the render to disk settings have their own dialog, and messages show as short toasts.
- feat: new tutorial "Using the plugin". Right after a plugin is connected, and once an export with markers exists, it walks through the plugin's panel on screenshots of it, brings the markers into DaVinci Resolve, Premiere Pro or Pro Tools and sends a new one back, and notices both syncs by itself. Accounts that signed in a plugin before get it marked as completed. In the plugins, a sync to PostPin now says "Synced to PostPin" like the other direction.
- feat: the plugins are for members and up – a reviewer can't sign a plugin in any more (the device page says why), the plugin API refuses reviewers, and the plugins show "The plugin needs the Member role" instead of an error
- feat: PostPin Guides – the "Your first upload" tutorial for new accounts (from creating the organization to the first export), a share links tour on the review page, and a PostPin Guides page in the account menu to start them again
- refactor: remove the getting started tutorial (welcome page, review and sharing tours) to make room for PostPin Guides; new accounts now start on the dashboard
- feat: screening guests follow the presenter – while a screening runs, guests have no video and their playhead stays in sync with the screen; once it ends, the link works like a normal share link (all qualities, own playhead) until the screening is started again
- feat: guests are sent away as soon as their share link is deleted or expires, instead of only with their next request
- feat: sign in with Google, Microsoft, GitHub, Apple or your own OIDC provider, with passkeys, and protect your password with two-factor authentication. Enter submits the login and sign-up forms.
- feat: the invite dialog only invites, in three tabs: people from your organization, by e-mail and by link, with Reviewer as default and no Admin role; who has access, pending invitations and active invite links moved to a new "Manage access" item in the project and timeline menus; the share links button of an export moved to the right end of the header; invalid e-mail addresses no longer show "undefined"
- feat: drop a video on the review page to upload it as a new export of the same timeline; the upload dialog's cut settings are collapsed by default and switch between "Detect cuts" and "Import EDL"

### Patch Changes

- fix: a timeline imported from a wrong EDL or FCPXML can be replaced with detected cuts again; imported markers stay
- fix: scrolling on landing page and links in settings for docs and landing page
- fix: the PostPin Guides tour waits for the first tutorial, and guides start fresh after signing in as someone else in the same tab
- fix: live sync on share and screening links – guests now see category changes (color, name, merge) on their markers without reloading
- feat(plugins): "Additionally render to disk" in the Resolve plugin now renders the timeline with a chosen preset into a folder while the export uploads; the marker buttons show which way the markers go (editing app ⇄ PostPin) with a marker animation while syncing, and disabled actions explain why they can't run yet
- fix: the screening button no longer stays on "End screening" after the screening link was revoked

## 0.5.2

### Patch Changes

- **Drag and drop upload**: Drop a video onto a timeline's exports page to upload it, no need to open the upload dialog first.
- **Link previews**: Links to the landing page show a preview image in chats and social media.

## 0.5.1

### Patch Changes

- **Landing page screenshots**: The landing page shows screenshots made with our own footage.

## 0.5.0

### Minor Changes

- **Landing page**: Visitors who aren't signed in see a page that walks through how PostPin works, from the edit to the review and back. Only on instances that turn it on.

## 0.4.0

### Minor Changes

- **Getting started tutorial**: New accounts are guided step by step: create an organization, a project and a timeline, get the plugin, upload the first export. On the first export it explains markers and how to share. The dashboard shows where you left off, and your profile can start the tutorial again. Invited members and existing accounts don't get it.

### Patch Changes

- **Keyboard shortcuts on Windows**: Cut, copy, paste, select all, delete and multi-select of markers use Ctrl outside Apple keyboards, instead of the Windows key.
- **Organizations with the same name**: Creating an organization whose name already exists no longer fails, and errors show in the dialog.

## 0.3.0

### Minor Changes

- **Screening mode**: Present an export in a window of its own on a projector or TV and control it from the review page. The audience joins with a QR code on their phones and adds markers while it plays; they land in a category for that screening.
- **Category presets**: Built-in presets for PostPin, DaVinci Resolve, Premiere Pro, Avid and Final Cut use the same names and colors as those programs, so synced markers land in the right category. Save your own categories as a preset for the whole organization. New projects start with the PostPin preset.
- **Delete unused categories**: One click removes every category without markers.
- **Import markers and cuts from EDL and XML**: Upload an EDL or FCPXML next to the video to get its markers and cuts.
- **Reworked marker panel**: Click a marker to select it, expand it with Enter or a double click, jump to it with the locate button. The selected marker scrolls into view, markers under the playhead are highlighted, and search also finds authors, guests and dates. Timecode or frames is one setting for the whole app and is remembered.
- **Guest category**: The category for guest markers is a normal category now, you can rename it like any other.
- **4K review**: Exports from 4K sources get a 2160p version. The automatic quality never loads more than the player can show.

### Patch Changes

- **Breadcrumbs on phones**: Larger touch targets, the list fits narrow screens and opens above the page content.
- **Breadcrumb lists**: Show an error with a retry instead of spinning forever, and reload on every open so new or renamed items show up.
- **Category renaming**: Fixed renaming categories.

## 0.2.1

### Patch Changes

- **Upload in the browser**: Upload an export straight from the browser, without a plugin. PostPin detects the cuts, and you can change the cut detection's sensitivity afterwards.
- **Share dialog**: Fixed the share dialog not opening on self-hosted servers.

## 0.2.0

### Minor Changes

- **Share links**: Share an export with people who don't have an account. They join with their name, watch, and add their own markers. Choose which panels they see (timeline, markers), add a note, set an expiry, show a QR code or send the link by e-mail. Each link shows its visits, guests and when it was last opened.
- **Breadcrumbs**: The header shows where you are (project, timeline, export) and lets you switch to another one from a dropdown. Each level has its own share button.
- **Marker ranges**: Markers can cover a range instead of a single frame.
- **Review on phones**: Markers open full screen and you swipe between them, reply right there, and use the iPhone's own fullscreen player. Lists show as cards and dialogs as bottom sheets.
- **Markers on the scrub bar**: Without the timeline panel (on phones, in share links, in fullscreen) the scrub bar shows each marker in its category color, and tapping one jumps to it.
- **Clip colors**: The timeline shows clips in the colors they have in Resolve or Premiere.
- **Processing status in the player**: While an export is being processed, the video area shows what's still running. Thumbnails and seek previews appear without reloading.
- **Storage usage**: See how much storage your organization, your account and each export use. Organizations and users can have storage limits.
- **Delete your account**: Delete your own account in your profile, confirmed with your password. Markers, comments and exports stay with the organization as "Deleted User".
- **Members in the organization settings**: Members moved into the organization settings, which every member can open now.
- **New marker dialog**: Creating a marker has a new look, with a default category.

### Patch Changes

- **Passwords in the browser console**: Login and sign-up no longer write your password to the browser console.
- **Scrolling**: The scrollbar stays below the header, and new pages start at the top.

## 0.1.0

### Minor Changes

- **First release**: Review your edits in the browser.
  - Organizations with members and roles (owner, admin, member, reviewer). Invite people by e-mail or invite link, to the whole organization or to a single project or timeline.
  - Projects, timelines and exports: create, rename, delete and search them, as a table or as cards.
  - A player with quality selection, timecode or frames, playback speed, jumping to the previous or next marker, and fullscreen.
  - The timeline of your edit with zoom, a movie barcode and a thumbnail per shot.
  - Markers with comments, categories and colors. Filter by category, search, select several, copy and paste them, move them by timecode or frames.
  - Rename and merge categories.
  - Owners can delete their organization with everything in it.
