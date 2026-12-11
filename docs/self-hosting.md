# Self-Hosting PostPin

## Overview

To run PostPin on your own server, you need Docker, a containerization platform that runs Linux containers. PostPin is distributed as a set of Docker images, and the easiest way to run them is with Docker Compose. PostPin ships as two images: the app (web interface and API) and a worker that processes uploaded media, e.g. transcoding videos and creating thumbnails. In addition, PostPin needs a Postgres database, a Redis queue and S3-compatible storage for media. The easiest way to get all of these is with the bundled `compose.yml` (in `deploy/` of this repository), which runs PostPin, Postgres, Redis and a small S3 server called rustfs.

## Requirements

- a linux server with Docker and Docker Compose installed (any basic VPS will do, although transcoding videos is CPU-intensive and may be slow on small instances)
- a domain name and TLS certificate (PostPin requires HTTPS for sign-in and media uploads). You need two hostnames pointing to the server: one for the app and one for media storage, e.g. `postpin.example.com` and `media.example.com`
- a reverse proxy that terminates TLS, see [Reverse Proxy & TLS](#reverse-proxy--tls)
- a working SMTP server for sending email verification, password reset and invitation emails (PostPin will start without it, but users can't verify their address or reset their password)

## Quickstart

1. Download `compose.yml` and the example configuration into a new directory:

   ```sh
   mkdir postpin && cd postpin
   curl -fsSLO https://github.com/PostPin-io/postpin/releases/latest/download/compose.yml
   curl -fsSL -o .env https://github.com/PostPin-io/postpin/releases/latest/download/env.example
   ```

2. Edit `.env` and replace every `change-me`. Generate the secrets with:

   ```sh
   openssl rand -hex 32   # BETTER_AUTH_SECRET
   openssl rand -hex 24   # POSTGRES_PASSWORD
   openssl rand -hex 16   # S3_ACCESS_KEY
   openssl rand -hex 32   # S3_SECRET_KEY
   ```

   Set `BETTER_AUTH_URL` and `S3_PUBLIC_ENDPOINT` to the two public URLs, and fill in your SMTP
   server. Put your own email address into `ADMIN_EMAILS`.

3. Start PostPin:

   ```sh
   docker compose up -d
   docker compose ps   # wait until app, db, redis and rustfs are healthy
   curl http://localhost:3000/health   # {"status":"ok"}
   ```

   The first start applies all database migrations, which takes a few seconds. All data is stored
   in `./data` next to `compose.yml`: the database in `data/db`, the job queue in `data/redis` and
   all media in `data/s3`. Make sure the disk has room for your media.

4. Set up your [reverse proxy](#reverse-proxy--tls) for both hostnames.

5. Open `BETTER_AUTH_URL` in your browser, sign up with the address from `ADMIN_EMAILS` and verify
   it. You can then reach the admin area at `/admin`.

## Config

PostPin is configured through environment variables, set in the `.env` file next to your
`compose.yml`. Variables without a default are required. Values marked _set by compose.yml_ are
the same for every installation of the bundled stack; only set them if you run PostPin without it,
e.g. with an external database or S3 storage.

### Compose

These only configure `compose.yml` itself:

| Variable          | Default  | Description                                                                                   |
| ----------------- | -------- | --------------------------------------------------------------------------------------------- |
| `POSTPIN_VERSION` | `latest` | Image tag to run, e.g. `1.4.2`. `latest` follows every release, including new major versions. |
| `APP_PORT`        | `3000`   | Port on localhost the app listens on, for your reverse proxy.                                 |
| `S3_PORT`         | `9000`   | Port on localhost the bundled rustfs listens on, for your reverse proxy.                      |

### App

| Variable             | Default | Description                                                                                                                                                                                                               |
| -------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BETTER_AUTH_URL`    |         | Public URL of your instance, e.g. `https://postpin.example.com`. Used for sign-in, links in emails and the S3 CORS rule. `compose.yml` also passes it to the app as `ORIGIN`, which form submissions are checked against. |
| `BETTER_AUTH_SECRET` |         | Secret for signing sessions, at least 32 characters. Generate one with `openssl rand -hex 32`. Changing it signs everyone out.                                                                                            |
| `ADMIN_EMAILS`       | (empty) | Comma-separated emails that get system admin access (`/admin`). Only applies once the address is verified.                                                                                                                |

### Legal links

Links to your legal pages. Each one shows in the footer and on share links once it is set; the
terms and the data processing agreement are also linked on the sign-up page. Leave them empty to
hide the links. If your instance is publicly reachable, you are the operator: you need your own
imprint and privacy policy, and if other organizations use your instance, a data processing
agreement with them (GDPR Art. 28).

| Variable      | Default | Description                                                       |
| ------------- | ------- | ----------------------------------------------------------------- |
| `IMPRINT_URL` | (empty) | Your imprint (Impressum), e.g. `https://example.com/imprint`.     |
| `PRIVACY_URL` | (empty) | Your privacy policy.                                              |
| `TERMS_URL`   | (empty) | Your terms of service.                                            |
| `DPA_URL`     | (empty) | Your data processing agreement, linked on sign-up with the terms. |

Only `http://` and `https://` URLs are accepted.

### Database

| Variable            | Default              | Description                                                                                                                                                       |
| ------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POSTGRES_USER`     |                      | User the bundled Postgres container is created with.                                                                                                              |
| `POSTGRES_PASSWORD` |                      | Password for that user.                                                                                                                                           |
| `POSTGRES_DB`       |                      | Database the bundled Postgres container is created with.                                                                                                          |
| `DATABASE_URL`      | _set by compose.yml_ | Connection URL used by app and worker, built from the three values above. Because the password becomes part of this URL, avoid characters like `@ / : ? #` in it. |
| `SKIP_MIGRATIONS`   |                      | Set to `true` to skip database migrations on startup.                                                                                                             |

### Storage

See [Storage & Uploads](#storage--uploads) for how the two endpoints work together.

| Variable              | Default                       | Description                                                                                                                            |
| --------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `S3_ENDPOINT`         | `http://rustfs:9000`          | Endpoint app and worker use for all S3 operations. Set it to use an external provider instead of the bundled rustfs.                   |
| `S3_PUBLIC_ENDPOINT`  | `S3_ENDPOINT`                 | Endpoint in presigned URLs for browsers and plugins. Required with the bundled rustfs: the public URL your reverse proxy serves it on. |
| `S3_FORCE_PATH_STYLE` | _set by compose.yml_ (`true`) | `true` for URLs like `endpoint/bucket/key`, which most self-hosted S3 servers (including rustfs) need.                                 |
| `S3_ACCESS_KEY`       |                               | Access key. For the bundled rustfs this also sets its admin user.                                                                      |
| `S3_SECRET_KEY`       |                               | Secret key. For the bundled rustfs this also sets its admin password.                                                                  |
| `S3_BUCKET`           |                               | Bucket for all media. Created on startup if it doesn't exist.                                                                          |
| `S3_REGION`           |                               | Region, e.g. `eu-west-1`. Self-hosted servers accept any value.                                                                        |

### Storage limits

See [Storage Limits](#storage-limits-1) for how quotas are counted and enforced.

| Variable                     | Default                           | Description                                                                                                                          |
| ---------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `STORAGE_DEFAULT_ORG_QUOTA`  | (empty, unlimited)                | Default quota per organization, e.g. `50 GB` or `1.5 TiB` (KB/MB/GB/TB are decimal, KiB/MiB/GiB/TiB binary).                         |
| `STORAGE_DEFAULT_USER_QUOTA` | (empty, unlimited)                | Default quota per user, counted over the exports they uploaded in all organizations.                                                 |
| `STORAGE_CAPACITY`           | (empty)                           | Total storage shown in the admin storage chart. Takes precedence over `STORAGE_DISK_PATH`. Set it to your rustfs bucket quota.       |
| `STORAGE_DISK_PATH`          | _set by compose.yml_ (`/storage`) | A path on the storage disk; the chart shows its size and free space. Leave both this and `STORAGE_CAPACITY` empty to hide the chart. |
| `UPLOAD_MAX_FILE_SIZE`       | (empty, no limit)                 | Largest file one upload may have, e.g. `20 GB`, for the editor plugins and the web upload alike. Bigger uploads get HTTP 413.        |

### Transcoding

| Variable         | Default  | Description                                                                                                                                                                                                                                                    |
| ---------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TRANSCODE_MODE` | `plugin` | Who encodes the review versions (1080p, 720p, 480p, never larger than the export). `plugin`: the NLE plugins encode them on the editor's machine and upload them with the export; the server encodes when a plugin can't. `server`: the worker always encodes. |

| Variable                | Default | Description                                                                                                                                                                                                       |
| ----------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `REMOTE_WORKER_TIMEOUT` | `120`   | Seconds an upload waits for a [remote worker](#remote-workers) to take it while one is online. After that, or right away when none is online, the server's own worker processes it. `0` turns remote workers off. |

### Queue

| Variable        | Default                        | Description                |
| --------------- | ------------------------------ | -------------------------- |
| `REDIS_HOST`    | _set by compose.yml_ (`redis`) | Redis host.                |
| `REDIS_PORT`    | _set by compose.yml_ (`6379`)  | Redis port.                |
| `REDIS_USE_SSL` | `false`                        | `true` to connect via TLS. |

### Email

PostPin sends email verification, password reset, invitation and share-link mails, and a short
notice when an account is deleted. Without a working SMTP server the app still starts, but users
can't verify their address or reset their password. _Send test email_ on the admin page checks the setup.

| Variable         | Default     | Description                                             |
| ---------------- | ----------- | ------------------------------------------------------- |
| `SMTP_HOST`      |             | SMTP server.                                            |
| `SMTP_PORT`      |             | Usually `587` (STARTTLS) or `465` (TLS).                |
| `SMTP_SECURE`    | `false`     | `true` for TLS from the start (port 465).               |
| `SMTP_USER`      |             | SMTP user name.                                         |
| `SMTP_PASSWORD`  |             | SMTP password.                                          |
| `SMTP_MAIL_FROM` | `SMTP_USER` | Sender address, e.g. `"PostPin <noreply@example.com>"`. |

Every mail has an HTML and a plain-text part and carries the logo as an inline attachment, so it
needs no public image URL. Whether mails land in the inbox depends mostly on the sender domain: use a
`SMTP_MAIL_FROM` address on a domain your SMTP server may send for, and set up SPF, DKIM and DMARC for it.

### Sign-in

Each provider shows up as a button on the login and sign-up page once both its client ID and
secret are set. See [Sign-in Methods](#sign-in-methods) for the redirect URIs to register.

| Variable                  | Default          | Description                                                                                       |
| ------------------------- | ---------------- | ------------------------------------------------------------------------------------------------- |
| `DISABLE_PASSWORD_LOGIN`  | `false`          | `true` hides email and password on login and sign-up; users sign in with SSO or a passkey only.   |
| `GOOGLE_CLIENT_ID`        | (empty)          | Google OAuth client.                                                                              |
| `GOOGLE_CLIENT_SECRET`    | (empty)          |                                                                                                   |
| `MICROSOFT_CLIENT_ID`     | (empty)          | Microsoft Entra ID app registration.                                                              |
| `MICROSOFT_CLIENT_SECRET` | (empty)          |                                                                                                   |
| `MICROSOFT_TENANT_ID`     | `common`         | Your tenant ID to allow only your organization's accounts.                                        |
| `GITHUB_CLIENT_ID`        | (empty)          | GitHub OAuth app.                                                                                 |
| `GITHUB_CLIENT_SECRET`    | (empty)          |                                                                                                   |
| `APPLE_CLIENT_ID`         | (empty)          | Services ID of "Sign in with Apple".                                                              |
| `APPLE_CLIENT_SECRET`     | (empty)          | A signed JWT, valid for 6 months at most. See [Apple](#apple).                                    |
| `OIDC_DISCOVERY_URL`      | (empty)          | Your identity provider's `…/.well-known/openid-configuration` (Keycloak, Authentik, Entra ID, …). |
| `OIDC_CLIENT_ID`          | (empty)          |                                                                                                   |
| `OIDC_CLIENT_SECRET`      | (empty)          |                                                                                                   |
| `OIDC_NAME`               | `Single sign-on` | Label of the button, e.g. `Acme SSO`.                                                             |

## Reverse Proxy & TLS

PostPin doesn't terminate TLS itself. `compose.yml` publishes two ports on localhost only, and your
reverse proxy serves them under your two hostnames with HTTPS:

| Hostname (example)    | Proxies to       | Set as               |
| --------------------- | ---------------- | -------------------- |
| `postpin.example.com` | `localhost:3000` | `BETTER_AUTH_URL`    |
| `media.example.com`   | `localhost:9000` | `S3_PUBLIC_ENDPOINT` |

Whatever proxy you use, it must

- forward the original `Host` header to rustfs, because presigned URLs are signed for that host,
- not limit the request body size, because uploads are sent in parts of 32 MiB or more,
- not buffer uploads for a long time, so slow connections don't run into timeouts,
- not buffer `/live/`, the event stream that shows other reviewers' markers live, and keep it open
  for longer than a minute (the app sends a heartbeat every 25 seconds).

Serve the app over HTTP/2 if your proxy can: over HTTP/1.1 a browser keeps at most 6 connections
per hostname, and every open review tab holds one for its live markers.

If your proxy runs in a container itself, `localhost` is the proxy container: add it to the
`postpin_default` network and use `app:3000` and `rustfs:9000` instead.

### Caddy

[Caddy](https://caddyserver.com) gets and renews certificates automatically and meets all of the
above by default, live markers included. `/etc/caddy/Caddyfile`:

```caddyfile
postpin.example.com {
	reverse_proxy localhost:3000
}

media.example.com {
	reverse_proxy localhost:9000
}
```

### nginx

Get certificates with certbot or similar, then:

```nginx
server {
	listen 443 ssl;
	server_name postpin.example.com;
	# ssl_certificate ... / ssl_certificate_key ...

	location / {
		proxy_pass http://127.0.0.1:3000;
		proxy_set_header Host $host;
		proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
		proxy_set_header X-Forwarded-Proto $scheme;
	}

	# live markers: an event stream, passed through as it comes
	location /live/ {
		proxy_pass http://127.0.0.1:3000;
		proxy_set_header Host $host;
		proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
		proxy_set_header X-Forwarded-Proto $scheme;
		proxy_http_version 1.1;
		proxy_set_header Connection "";
		proxy_buffering off;
		proxy_read_timeout 1h;
	}
}

server {
	listen 443 ssl;
	server_name media.example.com;
	# ssl_certificate ... / ssl_certificate_key ...

	client_max_body_size 0;
	proxy_request_buffering off;

	location / {
		proxy_pass http://127.0.0.1:9000;
		proxy_set_header Host $host;
	}
}
```

## Storage & Uploads

Browsers and the editor plugins upload and download media **directly from S3**, not through the
PostPin app. The app only hands out short-lived presigned URLs. Your S3 storage therefore has to be
reachable from wherever your users are.

PostPin uses two endpoint settings:

| Variable             | Used by                                       | Example                     |
| -------------------- | --------------------------------------------- | --------------------------- |
| `S3_ENDPOINT`        | App and worker, for all S3 operations         | `http://rustfs:9000`        |
| `S3_PUBLIC_ENDPOINT` | Presigned URLs handed to browsers and plugins | `https://media.example.com` |

`S3_PUBLIC_ENDPOINT` is optional and falls back to `S3_ENDPOINT`.

- **Bundled rustfs (default compose setup):** leave `S3_ENDPOINT` unset, `compose.yml` falls back to `http://rustfs:9000`;
  point `S3_PUBLIC_ENDPOINT` at the public URL your reverse proxy serves rustfs on. App and worker talk to
  rustfs over the internal Docker network, so they keep working while your proxy, DNS or TLS
  certificate is still being set up, and large video transfers by the worker never have to leave the host.
- **External S3 (AWS S3, Cloudflare R2, Backblaze B2, …):** set `S3_ENDPOINT` to the provider's
  endpoint (for AWS `https://s3.<region>.amazonaws.com`) and leave `S3_PUBLIC_ENDPOINT` unset. The
  bundled rustfs keeps running, since app and worker wait for it on startup. PostPin works with providers
  that allow only 1000 parts per multipart upload, like Scaleway.

On startup PostPin creates the bucket if it does not exist and sets a CORS rule that allows
`BETTER_AUTH_URL` as origin. If your provider does not allow this via the API, create the bucket and
CORS rule manually (methods `GET, PUT, POST, DELETE, HEAD`, exposed headers
`ETag, Content-Range, Content-Length`).

> [!IMPORTANT]
> Presigned URLs are signed for a specific host. Your reverse proxy must forward the original `Host`
> header to rustfs (Caddy does this by default; for nginx add `proxy_set_header Host $host;`) and must
> allow large request bodies (uploads are sent in parts of 32 MiB or more, so set
> `client_max_body_size 0;` in nginx).

## Storage Limits

Every export counts towards the quota of its organization and of the user who uploaded it. Both
apply: an upload is rejected (HTTP 413, shown in the editor plugin) as soon as it would exceed
either one. The plugin and the web upload announce the file size before uploading, so PostPin
rejects an upload up front instead of after the transfer. `UPLOAD_MAX_FILE_SIZE` additionally
limits the size of a single file, independent of the quotas.

- **What counts:** the original, its proxies, and the generated images (thumbnail, seek images,
  shot thumbnails). Unfinished uploads reserve their announced size for 24 hours.
- **Defaults and overrides:** `STORAGE_DEFAULT_ORG_QUOTA` and `STORAGE_DEFAULT_USER_QUOTA` apply
  to everyone. System admins set different limits per organization and per user under
  `/admin/organizations` and `/admin/users`, and see the usage of the whole instance under
  `/admin/storage`. Organization owners and admins see their organization's usage in its
  settings, and every user sees their own on their profile.
- **A user quota above their organizations' quotas** is allowed, because it counts over all
  organizations. `/admin/users` points out the part a user can never use because their
  organizations together allow less.

The quotas don't stop other data from filling your disk. As a safety net, give the rustfs bucket a
hard quota too, ideally the same value as `STORAGE_CAPACITY`. rustfs then refuses writes beyond it,
even if PostPin's own check is wrong. Run this next to your `compose.yml`:

```sh
set -a && . ./.env && set +a
docker compose exec -T rustfs curl -s --fail-with-body \
  --aws-sigv4 "aws:amz:${S3_REGION}:s3" --user "$S3_ACCESS_KEY:$S3_SECRET_KEY" \
  -X PUT -H "Content-Type: application/json" \
  -d '{"quota":50000000000,"quotatype":"hard"}' \
  "http://127.0.0.1:9000/rustfs/admin/v3/set-bucket-quota?bucket=$S3_BUCKET"

# check it: quota_limit should show the new value
docker compose exec -T rustfs curl -s --aws-sigv4 "aws:amz:${S3_REGION}:s3" \
  --user "$S3_ACCESS_KEY:$S3_SECRET_KEY" \
  "http://127.0.0.1:9000/rustfs/admin/v3/quota-stats/$S3_BUCKET"
```

`"quota":0` removes the limit. rustfs checks multipart uploads only when they complete, so a large
upload can briefly take up more than the quota before it is rejected.

## Sign-in Methods

Besides email and password, users can sign in with passkeys, which need no configuration, and with
the SSO and social providers you configure under [Sign-in](#sign-in). Everyone can turn on
two-factor authentication (authenticator app plus backup codes) for their password in their
profile.

Register these redirect URIs with the provider, with your `BETTER_AUTH_URL` in front:

| Provider      | Redirect URI                   |
| ------------- | ------------------------------ |
| Google        | `/api/auth/callback/google`    |
| Microsoft     | `/api/auth/callback/microsoft` |
| GitHub        | `/api/auth/callback/github`    |
| Apple         | `/api/auth/callback/apple`     |
| Your OIDC IdP | `/api/auth/callback/oidc`      |

For OIDC, request the scopes `openid email profile`; PostPin uses PKCE.

**Existing accounts:** a first SSO sign-in with the email of an existing account connects the two,
but only if the provider reports the email as verified and the PostPin account's email is verified
too. Otherwise the user logs in with their password and connects the provider under _Profile →
Sign-in & security_. A first SSO sign-in with a new email creates an account.

**Passkeys** need HTTPS (or `localhost`) and are bound to the host name of `BETTER_AUTH_URL`.
Changing that host name invalidates every passkey.

**SSO-only instances:** with `DISABLE_PASSWORD_LOGIN=true`, existing users with a password sign in
through a provider with the same verified email, or with a passkey they added before.

### Apple

"Sign in with Apple" needs a paid Apple developer account. Create an App ID with _Sign in with
Apple_, a Services ID (your `APPLE_CLIENT_ID`) with your domain and the redirect URI above, and a
key for _Sign in with Apple_. Apple's client secret is a JWT signed with that key, valid for at
most 6 months; create it with

```sh
node packages/postpin/scripts/apple-client-secret.mjs AuthKey_XXXX.p8 <team id> <key id> <services id>
```

and set a reminder to create a new one before it expires. Users who hide their email get a
`@privaterelay.appleid.com` address. Apple only forwards mail to it from senders you register
under _Sign in with Apple for Email Communication_, so register your `SMTP_MAIL_FROM` address there.

## Remote Workers

The worker in `compose.yml` processes every upload on the server: it probes the file, makes
thumbnails, finds the cuts of a web upload and, when no plugin did, encodes the review versions.
On a server without much CPU, encoding is the slow part. Remote workers take the processing off
the server: other machines that ask the server for uploads to process, download the file, process
it and upload the results. They need no database, Redis or bucket credentials, only a worker key,
and they reach the server and the storage the same way the editor plugins do (so
`S3_PUBLIC_ENDPOINT` must be reachable from them).

Which machine processes an upload:

- An organization's own workers come first. A worker of the whole instance only takes an
  organization's upload after 30 seconds, or right away when none of the organization's workers is
  online.
- When no remote worker is online, or none took the upload within `REMOTE_WORKER_TIMEOUT`, the
  server's worker processes it. A remote worker that stops responding loses the upload after 90
  seconds, and the server takes over. Steps it finished count, the rest runs on the server.

There are three kinds of remote workers:

- **The worker image**, `ghcr.io/postpin-io/postpin-worker`, with `POSTPIN_WORKER_KEY` set. It then
  runs as a remote worker instead of the server's own, e.g. on a machine with more cores:

  ```sh
  docker run -d --restart unless-stopped --name postpin-worker \
    -e POSTPIN_URL=https://postpin.example.com \
    -e POSTPIN_WORKER_KEY=ppw_… \
    -v postpin-worker:/home/node/.config/postpin-worker \
    ghcr.io/postpin-io/postpin-worker:latest
  ```

  Use the same version as the server, like the server's own worker.

  With a graphics card, the worker encodes the review versions on it, which is much faster than
  x264. Give the container the GPU:

  - **NVIDIA** (NVENC): install the NVIDIA driver and the
    [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html)
    on the host, then add `--gpus all`.
  - **AMD and Intel** (VAAPI): add `--device /dev/dri --group-add "$(getent group render | cut -d: -f3)"`.
    The image brings the VA drivers. With rootless Docker, the host's `render` group doesn't
    reach the container: add `--user root` instead of `--group-add` (root in the container is
    your own user on the host there).

  The worker tries every GPU it gets when it starts and uses the first one that encodes, else x264.
  The list of workers in PostPin shows which encoder it uses; click a worker's name for what it
  found and why a hardware encoder didn't work. To check a machine without a server, run
  `diagnose` with the same GPU options: it lists what it finds and encodes a test clip with every
  encoder that works.

  ```sh
  docker run --rm --gpus all --device /dev/dri --group-add "$(getent group render | cut -d: -f3)" \
    ghcr.io/postpin-io/postpin-worker:latest diagnose
  ```

  Docker on a Mac runs in a Linux VM without the Mac's GPU: use the `postpin-worker` program or
  PostPin Desktop there.

- **The `postpin-worker` program**, for macOS, Windows and Linux (x64 and arm64), from the
  [releases](https://github.com/PostPin-io/postpin/releases) as `postpin-worker-<os>-<arch>`. It
  brings its own ffmpeg and uses the machine's hardware encoder where there is one (VideoToolbox on a Mac; NVENC, AMF or Quick Sync with an NVIDIA, AMD or Intel graphics card on Windows; NVENC or VAAPI on Linux), else x264. It updates itself to the server's version, checked
  against the release's checksums; `--no-update` turns that off. On Linux it needs glibc 2.28 or
  newer (any distribution since about 2019, not Alpine) and `libatomic1`, which minimal installs
  lack (`apt install libatomic1`, `dnf install libatomic`). For VAAPI, the user it runs as must be
  in the `render` group.

  ```sh
  postpin-worker --url https://postpin.example.com --key ppw_…
  ```

  | Option          | Variable                     | Description                                                                 |
  | --------------- | ---------------------------- | --------------------------------------------------------------------------- |
  | `--url`         | `POSTPIN_URL`                | The PostPin server.                                                         |
  | `--key`         | `POSTPIN_WORKER_KEY`         | A worker key, see below.                                                    |
  | `--concurrency` | `POSTPIN_WORKER_CONCURRENCY` | Uploads processed at once. Default: from the machine's cores.               |
  | `--name`        | `POSTPIN_WORKER_NAME`        | Shown in PostPin's list of workers. Default: the host name.                 |
  | `--no-update`   | `POSTPIN_WORKER_NO_UPDATE=1` | Stay on this version.                                                       |
  | `--diagnose`    |                              | Show what it finds on this machine, encode a test clip, exit. No server.    |
  |                 | `POSTPIN_WORKER_DIR`         | Where the worker keeps its id, so it stays the same worker after a restart. |

- **PostPin Desktop.** Any member can offer their computer to their organizations from the
  worker button in Desktop's title bar, with an upload limit and a pause while the laptop runs on
  battery. It only gets uploads the member can see. Owners and admins turn this off for their
  organization under _Settings → Workers_.

### Worker keys

A worker signs in with a worker key, which starts with `ppw_`:

- **Instance keys**, created by an instance admin under _Admin → Workers_: the worker processes
  uploads of every organization.
- **Organization keys**, created by an organization's owners and admins under _Settings →
  Workers_: the worker only processes that organization's uploads. Use these when a team brings its
  own machine.

The key is shown once. Both pages list the workers online, what they're working on, and let you
delete a key; its workers stop at their next request.

### Uploads from PostPin Desktop

PostPin Desktop uploads video files without an editing program too: drop them on its window, or
use _Upload it with PostPin Desktop_ in the web app's upload dialog. When the organization lets the
plugins encode (see `TRANSCODE_MODE`), Desktop encodes the review versions on the computer and
uploads them first, so the export can be reviewed while the original still uploads. An
interrupted upload continues where it stopped, also after a restart.

## Updates & Versions

PostPin will run database migrations automatically on startup, so you can update by pulling the new images and restarting the containers:

```sh
docker compose pull && docker compose up -d
```

This can be automated by Watchtower or similar tools. The app and worker images share the same version, so always update both at the same time, and remote workers running the image too. The `postpin-worker` program updates itself. The NLE plugins must speak the server's API version. Not every release changes it, but when one does, a plugin with another API version gets an error that names both, so update the plugins then too. Pin `POSTPIN_VERSION` to a version like `1.4.2` if you want to decide yourself when to update. If you set `SKIP_MIGRATIONS` to `true`, PostPin will skip migrations and may fail to start if the database is not up-to-date.

When the worker is stopped, it stops taking new jobs and gives the ones it is working on up to 25
seconds to finish. Jobs that take longer, like transcoding a long video, are put back into the
queue and start over once the worker is running again, so nothing is lost.

## Backups

> [!WARNING]
> PostPin does not provide any backup or restore functionality. You are responsible for backing up your data and restoring it in case of a failure if you self-host PostPin. Alternatively, you can use our SaaS offering, where we ensure that your data is backed up and can be restored in case of a failure.

What to back up:

- **Database:** don't copy `data/db` while Postgres is running, the copy may be inconsistent. Dump
  it instead: `docker compose exec db pg_dump -U <POSTGRES_USER> <POSTGRES_DB> > postpin.sql`
- **Media:** `data/s3`, e.g. with restic or rsync.
- **`.env`:** it holds your secrets. Without the same `BETTER_AUTH_SECRET` and S3 keys, a restored
  instance signs everyone out or can't read its storage.

`data/redis` only holds the job queue and doesn't need a backup.

## Troubleshooting

### Health check

`GET /health` answers `200 {"status":"ok"}` when the app is running and can reach the database, and
`503 {"status":"error"}` otherwise. It needs no login, so you can use it for your reverse proxy's or
uptime monitor's health checks.

### Port is already allocated

Another service on your server uses port 3000 or 9000. Set `APP_PORT` or `S3_PORT` in `.env` to a
free port and point your reverse proxy there.

### Uploads fail with 403 Forbidden

The signature of the presigned URL doesn't match the request. Check that `S3_PUBLIC_ENDPOINT`
matches the URL your proxy serves rustfs on exactly (scheme and hostname) and that your proxy
forwards the original `Host` header.
