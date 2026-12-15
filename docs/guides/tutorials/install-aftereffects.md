---
id: install-aftereffects
type: tutorial
title: Installing the After Effects plugin
status: implemented
minRole: member
needs: plugins
permission: plugin.use
trigger: automatic
starts: on the first visit to the export list of a timeline, when the user answers the plugin question with After Effects (see [plugin-workflow](plugin-workflow.md#the-plugin-question)) · from the PostPin Guides page; one in progress goes on on the dashboard
prerequisites: [may use the plugins (`permission`)]
code:
  - packages/postpin/src/lib/components/guides/tutorials/InstallAfterEffectsTutorial.svelte
  - packages/postpin/src/lib/components/guides/tutorials/InstallTutorial.svelte
  - packages/postpin/src/lib/components/guides/tutorials/InstallPrompt.svelte
  - packages/postpin/src/lib/downloads.ts
  - packages/plugin-aftereffects/scripts/build-ccx.sh
  - packages/plugin-aftereffects/public/manifest.json
  - packages/plugin-core/src/ui/Login.svelte
---

# Installing the After Effects plugin

**Goal:** The PostPin panel is installed in After Effects and signed in to the user's PostPin
account.

The same steps as [install-premiere](install-premiere.md): both are UXP plugins installed as a
`.ccx` through Creative Cloud. What differs is below.

## Steps

The shared install tutorial frame (see [plugin-workflow](plugin-workflow.md#install-tutorials)):
full screen, "Installing on: macOS | Windows" at the top of the card, "Back" / "Next" on the steps
outside the browser, progress stored on every step. The download is the same `.ccx` for both
systems: the button says "Download the plugin", with "The same file for macOS and Windows" instead
of a link to the other OS. The OS only changes the fallback command in `install`.

1. `download`: What the panel does (renders of the composition up, markers back as composition
   markers); requires **After Effects (Beta) 27.1 or newer** (`minVersion` in the manifest; UXP
   plugins run in the beta until Adobe releases them, planned for Q2 2027) and the Creative Cloud
   desktop app, signed in. "Already installed" goes to
   `open-in-nle`. **Done when:** the download is clicked.
2. `os-security`: On both systems. Double-click `PostPin-AfterEffects-<version>.ccx`; Creative Cloud
   warns that the plugin doesn't come from the Adobe Marketplace (it's not signed outside the
   Marketplace): that's expected, click "Install". **Done when:** "Next".
3. `install`: Creative Cloud installs it and confirms; updating later works the same way.
   "Nothing happened?" opens: make sure Creative Cloud runs and is signed in, else Adobe's
   installer from the command line (Terminal / Command Prompt), with the path for the selected OS:
   - **macOS:** `".../UnifiedPluginInstallerAgent.app/Contents/MacOS/UnifiedPluginInstallerAgent" --install ~/Downloads/<file>`
   - **Windows:** `"C:\Program Files\Common Files\Adobe\...\UnifiedPluginInstallerAgent.exe" /install "%USERPROFILE%\Downloads\<file>"`

   **Done when:** "Next".

4. `open-in-nle` ("Open in After Effects"): Start After Effects (Beta) (restart it if it was
   running), open a project and a composition, **Window → UXP Plugins → PostPin**. "PostPin isn't
   in the menu?" opens: check that it's the beta, 27.1 or newer, under Help → About After Effects,
   and that PostPin is listed among the installed plugins in Creative Cloud.
   **Done when:** "Next".
5. `connect`: Click "Login" in the panel; the server hint as in every install tutorial; approve
   the code in the browser. **Done when:** the plugin is signed in for this user (client
   `io.postpin.plugin.aftereffects`).
6. `done`: **Completion screen:** "After Effects is connected", what the panel can do now, a pointer
   to PostPin Guides. **Done when:** "Done"; the tutorial closes at once.

## Success feedback

- After `download` (only when the file itself downloads): "✓ Download started"
- After `connect`: "✓ Plugin connected"

## Notes

- To verify on both systems: the menu path in After Effects (Beta); that Creative Cloud installs a
  `.ccx` for the beta (the manifest's host is `AEFT`, not verified yet).
- Once UXP plugins reach the regular After Effects, the requirement drops "(Beta)".
- If the plugin is ever published on the Adobe Marketplace, `os-security` is left out (keep the
  step id).
- Not yet: screenshots; "Continue" into plugin-workflow.
- Roles: the plugins are for who edits or manages something (`plugin.use` of the Editor and
  Manager access; owners, admins and who may create projects too; signing in a plugin is refused
  for an account that only reviews or watches everywhere), so `needs` is `plugins`. Who only reviews or watches sees
  the row greyed out on the PostPin Guides page and is never asked the plugin question.
