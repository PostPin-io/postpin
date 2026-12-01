# Adding an editor

What to change when PostPin supports a new editing program, so it shows up everywhere it's
listed: on the landing page, in the install tutorials and on docs.postpin.io. REAPER was missing
from the landing page and the plugin question for days because only the adapter got built.

`packages/postpin/tests/unit/lib/plugin-programs.test.ts` fails when a PostPin Desktop adapter or
a host in `plugin-core/src/ui/hosts.ts` has no entry in `PLUGIN_PROGRAMS`, when a program has no
landing page icon, or when the PostPin Desktop install tutorial has no texts for it. It can't check
the texts themselves or the docs site, so go through the list below anyway.

## In this repo

### The plugin

- **A PostPin Desktop program** (like Pro Tools, REAPER, Baselight, FilmCraft, EffectCraft, SoundCraft): an adapter in
  `packages/desktop/src/adapters/<id>/`, registered in `ALL_ADAPTERS` in
  `packages/desktop/src/adapters/index.ts` with the `platforms` the program runs on (PostPin
  Desktop only offers it there; Linux only when the program has a Linux version and the adapter
  knows its paths there). Its `getCapabilities().hostName` is the short name
  stored with every marker set ("REAPER"). Add the program to `description` in
  `packages/desktop/package.json`.
- **A plugin of its own** (like Resolve, Premiere Pro, After Effects): a new
  `packages/plugin-<name>/` on `plugin-core`, its device-flow client in `DEVICE_CLIENTS`
  (`packages/postpin/src/lib/device-clients.ts`), its release job and assets in
  `.github/workflows/release.yml` and `packages/postpin/src/lib/downloads.ts`, its changelog in
  `scripts/release-notes.mjs`, and an install tutorial of its own
  (`docs/guides/tutorials/install-<name>.md`, an `Install<Name>Tutorial.svelte` registered in
  `GuideHost.svelte`, an icon on the PostPin Guides page, an entry in
  `packages/postpin/src/lib/guides.ts`).
  - An Adobe app with UXP: build on `packages/plugin-uxp` (panel, webview UI, sign-in, upload)
    like `plugin-premiere` and `plugin-aftereffects`; the package only brings its NleBridge.
  - A compositor with After Effects' model (comps, comp markers, layers): the conversions are in
    `packages/plugin-core/src/comp.ts`, shared by After Effects and EffectCraft.

### plugin-core

- `packages/plugin-core/src/ui/hosts.ts`: display name and logo, keyed by `hostName`.
- `packages/plugin-core/src/ui/logos/<icon>.png`: the official app icon, 128×128 PNG. Note where
  it comes from in the comment at the top of `hosts.ts`.

### Web app

- `packages/postpin/src/lib/plugin-programs.ts`: an entry in `PLUGIN_PROGRAMS`. The landing page
  ("Supported editors", and which programs it names for Linux) and the plugin question ("Which
  program do you work in?") are built from it, and so are the program and OS switches of the
  PostPin Desktop install tutorial. Its `os` must match the adapter's `platforms` (the test checks
  it); a plugin of its own stays on macOS and Windows.
- `packages/postpin/static/landing/<icon>.png`: a copy of the logo from plugin-core.
- A PostPin Desktop program: its texts in
  `packages/postpin/src/lib/components/guides/tutorials/InstallDesktopTutorial.svelte`
  (`download`, `open`, `done` and the label of the open step). Without them it gets Pro Tools'
  texts. Add it to the `install-desktop` description in `packages/postpin/src/lib/guides.ts`.
- `SyncToNleTutorial.svelte`: `SHOTS` has a panel screenshot per program; a program without one
  shows Resolve's. Add one when the panel looks different (`plugin-core`: run screenshots).
- The landing page's feature texts in `LandingPage.svelte` name some programs by hand (marker
  colour presets, screenshots). Check whether they still hold.

### Specs

The guide specs in `docs/guides/` list the programs by name. Update them in the same commit as the
code:

- `docs/guides/README.md`, rule 14 (which programs use PostPin Desktop)
- `docs/guides/tutorials/plugin-workflow.md` (`choose-nle`, `install`, the plugin question)
- `docs/guides/tutorials/install-desktop.md` (also its table of programs per OS) or the new
  plugin's install spec
- `docs/guides/tutorials/sync-to-nle.md`, if the program differs in wording (markers, project vs.
  timeline)

## In the docs repo (PostPin-io/docs)

The docs describe `main` only, so these changes go in with the next docs sync after the editor is
merged. Its `CLAUDE.md` has the same list under "A new editor".

- `docs/plugins/<id>.md`: a page of its own, with a `description:` in the frontmatter
- `docs/plugins/index.md`, `docs/guide/index.md`, `docs/guide/concepts.md` (what a timeline is
  called there), `docs/guide/guides.md` (the install tutorials)
- `docs/downloads.md` (`description:`), `src/components/Downloads/products.ts`, and the logo in
  `static/img/hosts/<icon>.png`
- `CLAUDE.md`, "Layout": the list of programs under `docs/plugins/`
