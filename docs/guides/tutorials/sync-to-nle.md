---
id: sync-to-nle
type: tutorial
title: Using the plugin
status: implemented
minRole: member
needs: plugins
permission: plugin.use
trigger: automatic
starts: right after a plugin is connected (after the `done` of an install tutorial, or on the dashboard for a plugin signed in without one), once an export with markers exists · from PostPin Guides: needs an export with markers (`getGuideStart`)
prerequisites: [a plugin connected (an install tutorial or plugin-workflow), an export with markers in an organization where the user may use the plugins (`permission`)]
code:
  - packages/plugin-core/src/ui/MainScreen.svelte
  - packages/plugin-core/src/ui/HostLine.svelte
  - packages/plugin-core/src/ui/HostDetailsModal.svelte
  - packages/plugin-core/src/ui/UploadTab.svelte
  - packages/plugin-core/src/ui/DestinationPicker.svelte
  - packages/plugin-core/src/ui/RenderToDisk.svelte
  - packages/plugin-core/src/ui/RenderToDiskModal.svelte
  - packages/plugin-core/src/ui/MarkersTab.svelte
  - packages/plugin-core/src/ui/MiniTimeline.svelte
  - packages/plugin-core/src/ui/MarkerHistoryModal.svelte
  - packages/plugin-core/src/lanes.ts
  - packages/plugin-core/src/sync.ts
  - packages/plugin-core/src/history.ts
  - packages/postpin/src/api/controllers/MarkerController.ts
  - packages/postpin/src/lib/components/guides/tutorials/SyncToNleTutorial.svelte
  - packages/postpin/src/lib/components/guides/tutorials/PluginPanelShot.svelte
  - packages/postpin/src/lib/components/guides/tutorials/plugin-panel.json
  - packages/postpin/static/guides/plugin-panel/
  - packages/plugin-core/preview/
  - packages/plugin-core/scripts/screenshots.mjs
  - packages/postpin/src/lib/components/guides/guides.remote.ts
  - packages/postpin/src/lib/components/guides/GuideHost.svelte
  - packages/postpin/src/lib/plugin-programs.ts
---

# Using the plugin

**Goal:** The user knows the plugin's panel, from the program to PostPin: the program follows the
open timeline, exports go up to a PostPin timeline, and markers travel both ways with one export.
They have brought markers into their program, added one and sent it back, and seen both arrive.

Wording as in every guide (README rule 14): **the plugin**, and where the program matters its name.
On Pro Tools the plugin is PostPin Desktop and markers are memory locations; the texts below say
"marker" and switch to "memory location" there, but the box in the plugin is called "Markers" there
too, so a text that names the box keeps that word. The tutorial says no "push" or "pull": the marker
buttons are symbols (the program's logo, an arrow, the PostPin logo), so the texts name the
direction ("Get all" next to PostPin, "Send all" next to <program>).

**Same words in the plugin:** an Apply reports "Synced. PostPin: … · <program>: …" (`applyLanes`
in `plugin-core/src/lanes.ts`), never "push" or "pull".

**Builds on the marker lanes** (`feat/plugin-ui-redesign`, `plugin-core/src/lanes.ts`): the
Markers tab shows both sides at once, the arrows between them stage what moves, and "Apply" writes
both directions in one go, only what changed, after saving one marker set (the state of both sides
before it) that the plugin's History can undo. This tutorial's texts and Detection assume it.

## The plugin's panel

What the tutorial walks through, in the order of its steps. Labels as in the plugin.

A header on top, then tabs: **Render & Upload** and **Markers** (PostPin Desktop adds **Upload
files**). The steps go through the header first, then the Render & Upload tab, then the Markers tab.

| Area              | In the plugin                                                                                                                                                                                               |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The program       | The header follows the open timeline and shows the connection. Desktop and Resolve also show the program name. Click the title for details or use "Info" in the account menu. Desktop has a program picker. |
| History           | The ⟲ button in the header, the program’s ⋯ menu in Markers and the History button under the lanes open the same backups with undo.                                                                         |
| Upload            | Render & Upload tab, "To": the PostPin project and timeline new exports go to (a project or timeline can be created right there), and "Name".                                                               |
| Render & Upload   | The button at the bottom of the tab: renders the open timeline and uploads it as a new export. The progress takes its place while it runs.                                                                  |
| Additional render | "Also render to disk: on/off" opens the "Render to disk" dialog (preset, folder, file name). Only for programs that can (`capabilities.renderToDisk`).                                                      |
| Exchange markers  | Markers tab, the export picker in PostPin's lane head: the export whose markers travel.                                                                                                                     |
| Markers           | The lanes: <program> left, PostPin right, one row per marker; arrows between them; "Send all →" and "← Get all" in the lane heads; "Apply" at the bottom.                                                   |

The panel is narrow and tall like a docked one; a wider window only gives the lanes more room. The
texts name the area ("next to PostPin", "Markers"), not a position on the screen.

## Steps

Full screen, in the frame of the install tutorials (`TutorialShell`): a card with the steps at the
top, "Back" / "Next" on the steps that happen outside the browser, progress stored on every step.
The tutorial can't highlight anything inside the plugin, so the card shows a **screenshot of the
panel** of the user's program with the area of the current step highlighted, in the tutorial
style (see Notes, "Screenshots of the panel"). The frame is wider than the other tutorials'
(`TutorialShell` `wide`), so the screenshot stays readable. The user switches between the plugin and this window, so every step says which
program it is about. <program> is the program of the connected plugin (see Notes).

1. `open-plugin`: **Title:** "Open the plugin". **Text:** "Open the PostPin plugin in <program>, with
   the timeline you're working on." Pro Tools: "Open PostPin Desktop next to Pro Tools, with the
   session you're working on." SoundCraft: "Open PostPin Desktop and pick SoundCraft in the program menu at the top,
   with the session you're working on." Baselight: "Open PostPin Desktop and pick Baselight in the program menu at the top,
   with the scene you're working on open in Baselight." The other PostPin Desktop programs: "Open
   PostPin Desktop and pick <program> in the program menu at the top, with the project you're working on."
   **Done when:** "Next".
2. `program`: **Title:** "<program>". **Text:** "The plugin automatically picks the timeline
   that's open in <program>." **Done when:** "Next".
3. `upload-to`: **Title:** "Where exports go". **Text:** "In Render & Upload, choose the PostPin
   timeline for your exports under To." No word about creating a project or timeline there: that depends
   on the role (rule 17). **Done when:**
   "Next".
4. `render-upload`: **Title:** "Render & Upload". **Text:** "Renders your timeline and uploads it
   to PostPin for review." **Done when:** "Next". Explained, not done: an upload isn't needed for
   the rest of the tutorial (see Notes, plugin-workflow). Naming the export is left out: the
   plugin names it by itself.
5. `render-to-disk`: **Title:** "Also a file for you". **Text:** "Turn on Also render to disk
   to save a second file while the review uploads. Choose a render preset and a folder." In
   Premiere Pro the second sentence reads "Choose an Adobe export preset (.epr) and a folder."
   **Done when:** "Next". Only for programs that support it (see Notes).
6. `exchange-with`: **Title:** "Choose the export for markers". **Text:** "In Markers, choose the
   export whose markers you want next to PostPin, for now: <project> › <timeline> › <export>. The
   plugin remembers it for this timeline." Names the export the tutorial chose (the latest one with
   markers). **Done when:** "Next".
7. `markers`: **Title:** "Markers go both ways". **Text:** "Markers shows the markers of <program>
   and of PostPin side by side. The arrows between them move a marker across; nothing changes until
   you click Apply." **Done when:** "Next".
8. `to-program`: **Title:** "Bring the markers over". **Text:** "Click Get all next to PostPin.
   What comes into <program> shows dashed; click Apply." **Done when:** the server saw the sync
   (Detection), or the quiet button "There's nothing to get, both sides are the same" (the markers
   are there already; see Detection).
9. `see-markers`: **Title:** "Your markers are on the timeline". **Text:** "A marker's category
   comes along as its color, and its name as a #tag in the description. Keep the tag, it keeps the
   category when the marker goes back." **Done when:** "Next". Not every marker has a tag: none
   without a category, and none for a category named after a color (e.g. "Resolve Blue", the color
   says it already, `toNleMarker`; matched by name, so it gets that color even when PostPin's color
   differs). In Baselight such a category ("Baselight VFX") is added to the scene when missing
   (`createsCategories`), so it needs no tag either. The text says "a marker's category", not
   "each marker".
10. `add-marker`: **Title:** "Add a marker". **Text:** "Add a marker on the timeline in <program>,
    or change one. Markers without a #tag get a category named after their color." **Done when:**
    "Next".
11. `to-postpin`: **Title:** "Send it back". **Text:** "Back in the plugin, click Send all next to
    <program>, and click Apply." The lanes read the program again when the plugin gets the focus
    back, so the new marker is there. **Done when:** the server saw the sync with at least one
    new or changed marker (Detection), or "I did it".
12. `history`: **Title:** "Every sync can be undone". **Text:** "History at the top of the plugin
    lists every sync, with a backup taken before it. Undo brings the markers back as they were;
    right after a sync, it's also under its message."
    **Done when:** "Next". Explained, not done.
13. `done`: **Completion screen:** "✓ You're set up in <program>". **Text:** "Bring the markers over
    before you start and send them back when you're done; only what changed travels. More under
    PostPin Guides in the account menu." **Done when:** "Open your export" (the review page of the
    export the marker went to) or "Done"; the tutorial closes at once.

## Detection

The web app only sees what reaches the server. The live updates of the review page
(`notifyMarkers`) don't reach a full-screen tutorial, so the tutorial polls (like `getPluginSignIn`,
every 3 s while the tab is visible) `getPluginTutorial` while `to-program` or `to-postpin` waits. Only what
happens after the step began counts, like a `signal` step in a tour. Steps 1–7, 9–10 and 12 happen
in the plugin or the program without a trace on the server, so they go on with "Next".

**The marker sets are the trace.** Every sync leaves one on the server, with what the tutorial
needs: `action`, `createdById`, `exportId`, `hostName`, `createdAt` and `summary`. ("PUSH" / "PULL"
stay words of the code.)

- **`to-program`:** a `MarkerSet` by the user, created after the step began: one with
  `action: PULL`, or one with `action: PUSH` whose `summary.nle` has at least one added or updated
  marker. An Apply in the lanes writes both directions with one backup: when something goes to
  PostPin too, the server's push (`POST …/markers/sync`) takes it, with the program's part in
  `summary.nle`; else the plugin creates a PULL set (`POST …/marker-sets`) before it writes into the
  program. Neither comes for an Apply that only links markers. Since the set comes first,
  `summary.nle` counts what was planned, not what was written: a marker that failed still counts
  (see Success feedback).
- **`to-postpin`:** a `MarkerSet` with `action: PUSH` by the user, created after the step began,
  whose `summary.postpin` has at least one added or updated marker. The server creates it in the
  same transaction as the push (`POST …/markers/sync`), also for a push that only links markers,
  hence the check (an empty one means the marker from `add-marker` didn't make it, e.g. another
  export chosen: the step keeps waiting).
- On any export, not only the one named in `exchange-with`: the user may have chosen another. The
  `exportId` of `to-postpin` is the export "Open your export" opens.
- No table and no API of its own for the tutorial, and no guessing from `nleId` / `updatedAt`.
  `getPluginTutorial` reads the user's latest `MarkerSet`s (`createdById`, indexed), and returns
  the id of the latest PULL (or PUSH that wrote into the program) and of the latest PUSH with an
  added or changed marker in PostPin. One Apply both ways can be both. The step stores
  the ids there were when it began (`pullBefore`, `pushBefore` in the progress context); another
  id means a new sync.

**Nothing to get:** when the markers are in the program already (the user synced before), the
lanes show "=" and "Get all" stays disabled, so no set comes. The step has a quiet button "There's
nothing to get, both sides are the same" that goes on, with the success feedback left out. `to-postpin` can't end like that: the user just added
a marker, so there is something to sync; "I did it" stays there as the quiet way out (a marker that
couldn't be written, see Notes). An older plugin can't sync at all (API version 2: it shows the
version mismatch screen), so there is no case of syncs without sets.

## Success feedback

- After `to-program`: "✓ Your markers are in <program>" (left out after "Nothing to sync"). No
  number: `summary.nle` counts planned markers, failed ones included; the plugin reports those
  itself in its warning.
- After `to-postpin`: "✓ Your marker is in PostPin"
- `done` is the confirmation: "✓ You're set up in <program>".

## Notes

- **Closed markers** stay in PostPin only: the program shows what's open. A pull leaves out the
  markers closed in PostPin and takes the ones the program has out of it; opened again in PostPin,
  the next pull brings a marker back. To close a marker in the program, the user types a second tag,
  #Done, in the same first line ("#VFX #Done", or just "#Done" without a category tag): the next
  push closes it in PostPin and takes it out of the program (`parseMarkerTags`). So no category may
  be called "Done" (`isReservedCategoryName`). `see-markers` doesn't mention it: one tag is enough
  to learn in this tutorial.
- **When it starts** (rule 3): right after the plugin is connected, that's when the user is at the
  plugin anyway. From an install tutorial: its "Done" hands over to this tutorial at once, in the
  same full-screen frame, if an export with markers exists. A plugin signed in without an install
  tutorial: on the dashboard at the next visit. **No export with markers yet** (typical right after
  plugin-workflow: the export just uploaded has no feedback yet): it waits and starts on the
  dashboard once one exists, i.e. when the feedback is in. Never in the middle of a review.
- **Overlap with [plugin-workflow](plugin-workflow.md)** (planned): it has the user choose a timeline
  and render and upload from the plugin. This tutorial only explains those areas (`upload-to`,
  `render-upload`, `render-to-disk`), so it fits both a user who came through plugin-workflow and
  one who only exchanges markers. Open: whether plugin-workflow then shrinks to choosing the program
  and the hand-over to the install tutorial, with the first upload done here as a Your-turn step.
- **Order with other guides:** tutorials go first (rule 3). If postpin-guides is due at the same
  time (first-upload just settled), this tutorial runs first and postpin-guides follows at the next
  dashboard visit.
- "**A plugin is connected**" means a valid session of a plugin client (`DEVICE_CLIENTS`), the same
  check as `connect` of the install tutorials. Existing accounts with a connected plugin shouldn't be
  surprised: the migration marks it completed for them.
- **<program>:** the `hostName` of the user's latest marker set, before that the plugin signed in
  most recently (its client in `PLUGIN_PROGRAMS` → DaVinci Resolve, Premiere Pro, Pro Tools). With several plugins
  connected, the first sync corrects it. `hostName` is the plugin's short name ("Resolve",
  "Premiere Pro", "Pro Tools"); the tutorial shows the display name like the plugin does
  (`plugin-core/src/ui/hosts.ts`: "Resolve" → "DaVinci Resolve").
- **Render to disk** (`render-to-disk`): only some plugins can (`capabilities.renderToDisk` is
  `true` in the Resolve, Premiere Pro and After Effects plugins and for EffectCraft, `false`
  in Pro Tools). The web app has no
  `capabilities`, so it is a flag per program in `PLUGIN_PROGRAMS` (`lib/plugin-programs.ts`,
  also the display names and "memory location" for Pro Tools); whoever enables render to disk in
  another plugin sets it there too.
- **The plugin answers in the Markers tab:** the outcome of an Apply shows on top of the lanes
  ("Synced. PostPin: 1 new · DaVinci Resolve: 3 new."), with "Undo" right under it; warnings stay
  as an alert. From another tab it also shows as a toast for a few seconds.
  The tutorial's own success feedback is the confirmation that counts; it doesn't quote the toasts.
- **Markers that can't be written:** the plugin lists them with the reason in a warning, and links
  the rest. In DaVinci Resolve a marker on a taken frame goes to the next free one instead of
  failing, so `see-markers` needs no word on it.
- **Remembered destinations:** the plugin remembers "To" and the export in the Markers tab per
  timeline of the program, also after a restart. `exchange-with` may find the export chosen
  already; the text works either way.
- **Export it uses:** the latest export with markers in an organization where the user may use the
  plugins (`plugin.use`: Editor or Manager access there; someone can edit one project and only
  review another), found like
  `getGuideStart`. Deleted markers don't count: they are deleted for real, the marker sync only
  remembers them in `DeletedMarker`. Without one, the row on the PostPin Guides page says what's missing (`restartHint`), and
  the tutorial doesn't start.
- **Role:** the plugins are for members and up (`plugin.use`, `apiAuthorize`), so `minRole` is
  Member; and only with Editor or Manager access somewhere, or the right to create projects
  (`needs: plugins`). The export it brings markers from is one where the plugin may be used:
  never one the user only reviews or watches.
- **Desktop only** (`wide`, like first-review): the plugins run on a computer; on a phone it doesn't
  start on its own and waits for a wide screen. Started by hand it runs anyway.
- **Without a program** (started by hand before any plugin was signed in): the texts say "your
  editing program" and leave out `render-to-disk`.
- **Length:** 13 steps is long for rule 15. Steps 2–7 are Look steps of one or two sentences each;
  if it feels long when built, `render-to-disk` can go into `render-upload`, and `markers` into
  `to-program`.
- **What the texts may promise,** with the new marker sync: only changes travel, a change made only
  in the target survives a sync, and deletions only travel when the user stages them (a ✕ arrow,
  or "Include n" under the lanes). The tutorial doesn't teach deleting or conflicts: the lanes show
  them where they happen.
- **The lanes** (`MarkersTab`, `lanes.ts`): <program> left, PostPin right, one row per marker
  sorted by timecode, made from the push and the pull plan of one reading of both sides, so they
  follow the same rules. A marker sits in the lane where it exists; one deleted on a side since the
  last sync shows there struck through ("deleted here"), a changed one says what changed, a done one
  "✓ done". Between the lanes, per row, the moves the rules allow: → copies to PostPin, ← into the
  program, →✕ / ✕← delete on the side the ✕ is on, the archive arrow takes a done marker out of the
  program (it stays in PostPin), "=" when both are the same. A marker changed on both sides has both
  arrows: the user picks the side that wins. A click only stages: the target cell shows the result
  dashed ("+ will be added", "✎ will be updated", "− will be deleted"), the bar at the bottom counts
  "n → PostPin · m → <program>" with "Discard" and "Apply". "Send all →" / "← Get all" stage the new
  and changed markers of one side (the old "Add & update"). Once something is staged towards a
  side, a note above the Apply bar names what they left out there (markers deleted on the other
  side, markers this side deleted) with "Include n", which makes it the old "Match": it only adds
  those rows, the ones the user staged stay, and ✕ dismisses it until nothing is staged. When
  "Send all" / "Get all" have nothing to take (disabled, the tooltip says why), the note shows
  right away, so deleted markers never take one click per row. Above the lanes, always in view while the rows scroll: a mini timeline (both sides; what
  differs or is staged as diamonds over the rest, staged ones dashed, markers the same on both
  sides only as faint ticks, so the differences stand out on a busy timeline; one side alone shows
  all its markers as diamonds) with the follow button and "Reload" (an icon) beside it, then one
  row of segments: "Both" / <program> / PostPin (an arrow and the two logos), "All" / "Differences",
  "Any" / "Open" / "Done" (their icons with the counts), and the categories on the right (chips up
  to 8 on a row below; more go into a "Categories" dropdown with a search, only the picked ones stay
  as chips). Words and counts give way as the panel narrows, the tooltips keep them. The filter also
  limits "Send all" and "Get all". A marker's note (its description,
  without the #tags) shows in its cell on one line. **One side alone** (<program> or PostPin in
  the filter, or a click on that side's logo on the mini timeline, like a solo in a mixer; a second
  click shows both again) is for reading: one column of that side's markers, each with its
  category and its whole note (three lines, "More" for the rest), no arrows, no "Send all" /
  "Get all", no "All" / "Differences"; the status and category filters count that side only. The
  other track of the mini timeline stays, empty and faded. Staged moves stay staged meanwhile (the
  Apply bar says so, with "Show both"). The choice lasts while the plugin runs, like the filter. A click on a marker (or a diamond)
  moves the program's playhead there where the program can (`Capabilities.seeks`: not FilmCraft,
  EffectCraft and SoundCraft yet). The other way round, where the program can tell
  (`Capabilities.readsPlayhead`, asked 4× a second while the tab shows): its playhead runs as a red
  line over the mini timeline and between the rows, the row right at it gets a red ring, and the
  follow button beside the mini timeline (on by default, with the timecode where there's room) keeps
  the line in view; scrolling the rows by hand turns it off. Pro Tools only reports its edit
  cursor, not where playback is. A PostPin marker has ↗ (opens it on the review page,
  `?marker=<id>`) and a circle that ticks it off or opens it again (`POST …/markers/resolve`, the
  review page's undo covers it). Apply reads both sides again first: when a staged marker changed since,
  it writes nothing and says so. The tutorial only uses "Get all", "Send all" and "Apply"; it
  doesn't teach deleting, conflicts or the filter, the lanes show them where they happen.
- **Clear all timeline markers…** is in the ⋯ menu beside the program name in the Markers tab.
  This action is outside the tutorial. It backs up and deletes all markers in the open timeline,
  including filtered-out markers. PostPin comments stay unchanged. History can undo the deletion.
- **History** (`MarkerHistoryModal`) groups marker actions and uploads by local day. Uploads
  appear once the original has arrived, at the export's creation time. Select an upload to open
  the export in the browser. Syncs use the same positions as the marker lanes, with the program
  on the left and PostPin on the right. The arrow between the logos shows which way markers moved.
  Only marker actions can be restored. Select a marker action to see
  all changes, or a count to see just the new, changed or deleted markers. The detail view shows
  timecodes, notes and the previous and new values of changed fields. Older backups show counts
  where individual changes are unknown. Back returns to the same position in the list.
  “Restore to before <time>…” always restores the entire affected side or sides, even with a
  filter active. It replaces later changes and takes another backup first. The tutorial only
  explains History so the user's new marker stays in place.
- **Screenshots of the panel** (`PluginPanelShot`): one per program (DaVinci Resolve, Premiere
  Pro, After Effects, Pro Tools) and tab (Render & Upload, Markers with "← Get all" staged), made from the real
  panel with demo data, so they can't drift from it. Each step names its tab and area (`AREAS` in
  `SyncToNleTutorial`). The areas are marked in the panel with `data-guide="sync-to-nle/<area>"`
  and measured when the screenshots are taken (`plugin-panel.json`, in percent of the image, per
  tab); the highlight is a ring in the tutorial style, everything around it dimmed. The panel is
  narrow and tall, so the screenshot sits beside the text on a wide screen and above it on a narrow
  one. After changing the panel: `pnpm --filter @postpin-io/plugin-core run screenshots` (the preview
  in `plugin-core/preview/` with demo bridges and a small demo server, photographed by Electron
  offscreen at 480 px). `pnpm --filter @postpin-io/plugin-core run preview` opens the same preview in
  the browser. Pro Tools shows PostPin Desktop's third tab, "Upload files". Demo names only
  (Harbor Lights, Reel 1): the images are public.
- Continues from the install tutorials ([install-resolve](install-resolve.md),
  [install-premiere](install-premiere.md), [install-aftereffects](install-aftereffects.md),
  [install-desktop](install-desktop.md)) and
  [plugin-workflow](plugin-workflow.md).
- The id stays `sync-to-nle` (internal; planned guides could still be renamed, e.g. `plugin-tour`).
