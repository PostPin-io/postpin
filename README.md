<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo/DarkMode.svg">
    <img src="docs/logo/LightMode.svg" alt="PostPin" width="96">
  </picture>
</p>

<h1 align="center">PostPin</h1>

<p align="center">
  <strong>From your timeline to your client and back</strong><br>
  Upload a cut, collect notes from your team and clients, and pull them into your editor as markers.
</p>

<p align="center">
  <a href="https://postpin.io">Website</a> ·
  <a href="https://docs.postpin.io">Docs</a> ·
  <a href="https://docs.postpin.io/downloads">Downloads</a> ·
  <a href="https://docs.postpin.io/self-hosting/installation">Self-hosting</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="packages/postpin/static/landing/review-marker-dark.webp">
    <img src="packages/postpin/static/landing/review-marker-light.webp" alt="Adding a note on the review page" width="800">
  </picture>
</p>

## How it works

1. **One-click upload from your editor.** The plugin renders the timeline and uploads it. Every
   upload becomes a new version, and earlier versions keep their notes.
2. **Review with your team.** Everyone adds notes on the exact frame or across a whole shot, sorts
   them by department and discusses them in replies. Under the player, PostPin shows your timeline
   with all its cuts.
3. **Get feedback from your client.** Send a link. Your client types their name and starts adding
   notes, no account needed.
4. **Bring the notes back.** Pull the notes into your timeline as markers, in the colors of their
   categories. Work through them, upload the next version and pull again.

## Features

- **Screening mode**: play a cut on a projector or TV, everyone adds notes from their phone.
- **Shot grid**: every shot of the cut as a thumbnail, one click jumps to it.
- **Cut detection**: upload any video and PostPin finds the cuts, or takes them from an EDL or
  FCPXML.
- **Categories**: sort notes by department, with presets for the marker colors of Resolve,
  Premiere, Avid and Final Cut.
- **Versions**: every upload is a new version with its own notes; carry the open ones over.
- **Phone and tablet**: up to 4K, with a lower quality on a slow connection.

## Supported editors

Upload and pull notes right from your editor, on macOS and Windows. Anything else uploads in the
browser.

<table>
  <tr>
    <td align="center" width="110"><a href="https://docs.postpin.io/plugins/resolve"><img src="packages/postpin/static/landing/davinci-resolve.png" width="40" alt=""><br>DaVinci Resolve</a></td>
    <td align="center" width="110"><a href="https://docs.postpin.io/plugins/premiere"><img src="packages/postpin/static/landing/premiere-pro.png" width="40" alt=""><br>Premiere Pro</a></td>
    <td align="center" width="110"><a href="https://docs.postpin.io/plugins/aftereffects"><img src="packages/postpin/static/landing/after-effects.png" width="40" alt=""><br>After Effects</a></td>
    <td align="center" width="110"><a href="https://docs.postpin.io/plugins/protools"><img src="packages/postpin/static/landing/pro-tools.png" width="40" alt=""><br>Pro Tools</a></td>
    <td align="center" width="110"><a href="https://docs.postpin.io/plugins/reaper"><img src="packages/postpin/static/landing/reaper.png" width="40" alt=""><br>REAPER</a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://docs.postpin.io/plugins/baselight"><img src="packages/postpin/static/landing/baselight.png" width="40" alt=""><br>Baselight</a></td>
    <td align="center"><a href="https://docs.postpin.io/plugins/filmcraft"><img src="packages/postpin/static/landing/filmcraft.png" width="40" alt=""><br>FilmCraft</a></td>
    <td align="center"><a href="https://docs.postpin.io/plugins/effectcraft"><img src="packages/postpin/static/landing/effectcraft.png" width="40" alt=""><br>EffectCraft</a></td>
    <td align="center"><a href="https://docs.postpin.io/plugins/soundcraft"><img src="packages/postpin/static/landing/soundcraft.png" width="40" alt=""><br>SoundCraft</a></td>
    <td></td>
  </tr>
</table>

## Cloud or self-hosted

**Cloud**: sign up on [postpin.io](https://postpin.io) and start right away. Free while in early
access, servers in the EU.

**Self-hosted**: open source under the MIT license, run it on your own server with Docker. A setup
script asks for your domains and email settings:

```sh
curl -fsSLO https://github.com/PostPin-io/postpin/releases/latest/download/install.sh
bash install.sh
```

See the [installation guide](https://docs.postpin.io/self-hosting/installation).

## Development

You need Node.js, pnpm and protobuf (`brew install protobuf` on macOS).

```sh
pnpm -r run setup   # once
pnpm dev            # the web app and the API with hot reload
```

- [System architecture](docs/architecture/architecture.svg) (`pnpm charts` redraws it from
  `architecture.d2`)
- [Web upload](docs/web-upload.md): uploading videos from the browser instead of a plugin
- [Adding an editor](docs/adding-an-editor.md): what to change when PostPin supports a new
  editing program
- [Guide specs](docs/guides/README.md): the in-app tours and tutorials

### Changesets and releases

Every pull request that changes a package needs a changeset, otherwise the Changeset check fails.
Tests, READMEs and changelogs don't count.

```sh
pnpm changeset              # pick the packages and the bump, write the entry
pnpm changeset add --empty  # for changes users don't notice (refactors, CI, dependency bumps)
```

Pick the packages whose users notice the change:

- `@postpin-io/postpin`: the web app (review, sharing, organizations, the API)
- `@postpin-io/worker`: media processing (transcoding, thumbnails, cut detection)
- `@postpin-io/desktop`, `@postpin-io/resolve-plugin`, `@postpin-io/premiere-plugin`: the plugins
- `@postpin-io/deploy`: self-hosting (env vars, compose.yml, install script)

Write one entry as `**Title**: What changed, from the reader's side.` The CHANGELOG.md files, the
GitHub release notes and the in-app What's New show it as written; What's New leaves out
`@postpin-io/deploy`. Major, minor or patch decide the version bump and the section the entry goes
in.

All packages share one version, which is also the release tag. To release: `pnpm changeset
version`, commit, then tag `v<version>`. The Release workflow builds the release notes from the
changelogs (`scripts/release-notes.mjs`) and stops before publishing anything when a stable
version has none.
