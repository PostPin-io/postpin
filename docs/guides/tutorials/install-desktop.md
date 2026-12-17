---
id: install-desktop
type: tutorial
title: Installing PostPin Desktop
status: implemented
minRole: member
needs: plugins
permission: plugin.use
trigger: automatic
starts: on the first visit to the export list of a timeline, when the user answers the plugin question with Pro Tools, REAPER, Baselight, FilmCraft, EffectCraft or SoundCraft (see [plugin-workflow](plugin-workflow.md#the-plugin-question)) · from the PostPin Guides page; one in progress goes on on the dashboard
prerequisites: [may use the plugins (`permission`)]
code:
  - packages/postpin/src/lib/components/guides/tutorials/InstallDesktopTutorial.svelte
  - packages/postpin/src/lib/components/guides/tutorials/InstallTutorial.svelte
  - packages/postpin/src/lib/components/guides/tutorials/InstallPrompt.svelte
  - packages/postpin/src/lib/downloads.ts
  - packages/desktop/electron-builder.yml
  - packages/desktop/src/adapters/pro-tools/ptsl.ts
  - packages/desktop/src/adapters/craft/control.ts
  - packages/desktop/src/adapters/effectcraft/index.ts
  - packages/desktop/src/adapters/soundcraft/index.ts
  - packages/desktop/src/adapters/reaper/setup.ts
  - packages/desktop/src/adapters/baselight/setup.ts
  - packages/postpin/src/lib/plugin-programs.ts
  - packages/plugin-core/src/ui/Login.svelte
---

# Installing PostPin Desktop

**Goal:** PostPin Desktop is installed, signed in to the user's PostPin account and next to a
running Pro Tools, ready to set up REAPER or Baselight, or ready to start FilmCraft, EffectCraft or
SoundCraft.

## Steps

The shared install tutorial frame (see [plugin-workflow](plugin-workflow.md#install-tutorials)):
full screen, "Installing on: macOS | Windows | Linux" at the top of the card, "Back" / "Next" on
the steps outside the browser, progress stored on every step. The OS switch only offers the OSes the
chosen program runs on (`os` in `PLUGIN_PROGRAMS`, the same as the adapter's `platforms`, which
PostPin Desktop's own program menu filters by):

| Program                            | macOS | Windows | Linux |
| ---------------------------------- | ----- | ------- | ----- |
| Pro Tools, EffectCraft, SoundCraft | ✓     | ✓       |       |
| REAPER, FilmCraft                  | ✓     | ✓       | ✓     |
| Baselight                          | ✓     |         | ✓     |

Switching to a program that doesn't run on the chosen OS presets the detected OS if it does,
otherwise its first one.

PostPin Desktop works with several programs, so the card also has "Working in: Pro Tools |
REAPER | Baselight | FilmCraft | EffectCraft | SoundCraft" above the OS switch, one per PostPin Desktop program in
`PLUGIN_PROGRAMS`, stored as `program` in the context. The plugin question's answer
picks it; otherwise it is where the tutorial left off, or Pro Tools. The texts of `download`,
`open-in-nle` and `done` follow it; further programs get their variant here instead of a new
tutorial.

1. `download`: What PostPin Desktop does. Pro Tools: bounces of the session up, markers back as
   memory locations; requires **Pro Tools 2025.10 or newer**. REAPER: renders of the project up,
   markers back as markers and regions; requires REAPER on this computer, started at least once.
   Baselight: renders of the scene up, markers back as marks on its timeline; requires Baselight
   on this Mac (on Linux: this computer), so PostPin Desktop goes on the machine that runs it.
   FilmCraft: exports of the sequence up, markers back onto
   it; requires FilmCraft in its usual place. EffectCraft: the same with renders of the
   composition. SoundCraft: the session's picture with the mix up, markers back as markers in the
   session; requires SoundCraft in its usual place. "Need it for <other OS>?" switches when the
   program runs on exactly one other OS (with more, the switch at the top does it), "Already
   installed" goes to `open-in-nle`. On Linux the button downloads
   `PostPin-Desktop-<version>-x86_64.AppImage`. **Done when:** the download is clicked.
2. `os-security`: Only on Windows (the macOS app is signed and notarized). Opening
   `PostPin-Desktop-<version>-x64.exe` brings "Windows protected your PC": "More info", then "Run
   anyway". **Done when:** "Next".
3. `install`: **Done when:** "Next".
   - **macOS:** open `PostPin-Desktop-<version>-universal.dmg`, drag PostPin Desktop into
     Applications, open it from there and confirm "Open" once.
   - **Windows:** the installer runs by itself (one click, per user) and starts the app.
   - **Linux:** make the AppImage executable (its properties, or `chmod +x`) and open it; it runs
     without installing. Below, links to the `.deb` (Debian, Ubuntu) and `.rpm` (Fedora, Rocky
     Linux) of the same release, `PostPin-Desktop-<version>-amd64.deb` and
     `PostPin-Desktop-<version>-x86_64.rpm`, to install with the package manager.

   PostPin Desktop updates itself from then on.

4. `open-in-nle`: **Done when:** "Next".
   - **Pro Tools** ("Open Pro Tools"): start Pro Tools and open a session; keep PostPin Desktop
     open next to it. "PostPin Desktop can't reach Pro Tools?" explains its two errors ("Pro Tools
     is not running, or its scripting interface is disabled", "Pro Tools 2025.10 or newer is
     required").
   - **REAPER** ("Quit REAPER"): PostPin Desktop sets REAPER up by itself once (a script and a
     web interface of its own), which needs REAPER closed. So: quit REAPER if it's open and keep
     PostPin Desktop open; choosing REAPER comes on the completion screen.
   - **Baselight** ("Quit Baselight"): PostPin Desktop puts a script into Baselight's scripts
     folder, and Baselight only loads it when it starts. So: quit Baselight if it's open and keep
     PostPin Desktop open; choosing Baselight comes on the completion screen.
   - **FilmCraft** ("Quit FilmCraft"): FilmCraft only takes remote control when PostPin Desktop
     starts it, and the app's Program menu only shows after the sign-in. So: quit FilmCraft if
     it's open and keep PostPin Desktop open; choosing FilmCraft comes on the completion screen.
   - **EffectCraft** ("Quit EffectCraft"), **SoundCraft** ("Quit SoundCraft"): the same as
     FilmCraft. The three share the texts, only the name and what they upload differ.
5. `connect`: Click "Login" in PostPin Desktop; the server hint as in every install tutorial;
   approve the code in the browser. **Done when:** the app is signed in for this user (client
   `io.postpin.desktop`).
6. `done`: **Completion screen:** "PostPin Desktop is connected", what it can do now, a pointer to
   PostPin Guides. REAPER: choose REAPER in the program menu at the top, which sets it up, then start REAPER and
   open the project; "PostPin Desktop can't reach REAPER?" explains its three errors ("PostPin
   needs to set up REAPER once", "REAPER isn't set up on this computer yet", "REAPER doesn't
   answer"). Baselight: choose Baselight in the program menu at the top, which sets it up, then start Baselight
   and open a scene; "PostPin Desktop can't reach Baselight?" explains its errors ("PostPin has
   set Baselight up" or "Baselight hasn't loaded PostPin's script": restart Baselight; "Open a
   scene in Baselight first"). FilmCraft: choose FilmCraft in the program menu at the top in PostPin Desktop, it
   opens FilmCraft; "PostPin Desktop can't reach FilmCraft?" explains its two errors ("FilmCraft
   is running without remote control", "FilmCraft isn't installed"). EffectCraft the same, with
   "a composition" to open; SoundCraft the same, with the session to open. **Done when:** "Done"; the tutorial closes at
   once.

## Success feedback

- After `download` (only when the file itself downloads): "✓ Download started"
- After `connect`: "✓ PostPin Desktop connected"

## Notes

- Open: does Pro Tools need its scripting interface (PTSL) switched on somewhere? If so,
  `open-in-nle` explains it per OS.
- The Windows and Linux builds are x64 (built on x64 runners); an ARM64 build would need its own
  file name in `downloads.ts`, and on Linux an arm64 ffmpeg build.
- Linux: the other ArtCraft apps (EffectCraft, SoundCraft) join once they have Linux builds;
  FilmCraft is found in `/usr/bin`, `/usr/local/bin` or `/snap/bin`. Not tried yet on Linux:
  REAPER, Baselight and FilmCraft themselves.
- Once the Windows installer is signed, drop `os-security` for Windows too (keep the step id).
- Not yet: screenshots; "Continue" into plugin-workflow.
- Roles: the plugins are for who edits or manages something (`plugin.use` of the Editor and
  Manager access; owners, admins and who may create projects too; signing in a plugin is refused
  for an account that only reviews or watches everywhere), so `needs` is `plugins`. Who only reviews or watches sees
  the row greyed out on the PostPin Guides page and is never asked the plugin question.
