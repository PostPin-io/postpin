# syntax=docker/dockerfile:1
# PostPin media worker (ffmpeg transcoding, thumbnails, probing). Build from the repo root:
#   docker build -f packages/worker/Dockerfile --build-arg POSTPIN_VERSION=1.2.3 .
#
# One image for both kinds of worker: the server's own (database, Redis, bucket) and, with
# POSTPIN_URL and POSTPIN_WORKER_KEY set, a remote worker on any machine (see docker-start.sh).
#
# The worker is bundled with esbuild and migrations run through shared's own migrator, so the
# runtime image needs no node_modules at all.

ARG NODE_VERSION=26

# Our own ffmpeg/ffprobe (tools/ffmpeg), the same build as PostPin Desktop and the worker binary:
# the release pinned in versions.json, checked against its SHA-256
FROM node:${NODE_VERSION}-alpine AS ffmpeg
ARG TARGETARCH
RUN apk add --no-cache xz
COPY tools/ffmpeg/fetch.mjs tools/ffmpeg/versions.json tools/ffmpeg/LICENSE.md /tools/ffmpeg/
RUN node /tools/ffmpeg/fetch.mjs "linux-$([ "$TARGETARCH" = arm64 ] && echo arm64 || echo x64)" /ffmpeg

# --- Build (glibc, for native build tools like esbuild) -------------------------------------------
FROM node:${NODE_VERSION}-slim AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
# Same pnpm version as CI and local development (packageManager in package.json)
RUN npm install -g "$(node -p "require('./package.json').packageManager")"
COPY patches ./patches
# Every workspace manifest, so the workspace matches pnpm-lock.yaml
COPY packages/api-client-ts/package.json packages/api-client-ts/
COPY packages/desktop/package.json packages/desktop/
COPY packages/plugin-core/package.json packages/plugin-core/
COPY packages/plugin-electron/package.json packages/plugin-electron/
COPY packages/plugin-resolve/package.json packages/plugin-resolve/
COPY packages/postpin/package.json packages/postpin/
COPY packages/shared/package.json packages/shared/
COPY packages/worker/package.json packages/worker/
# husky is not installed in the image, so the root prepare script would fail
RUN npm pkg delete scripts.prepare
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
	pnpm install --frozen-lockfile --filter "@postpin-io/worker..."
COPY packages/shared packages/shared
COPY packages/worker packages/worker
RUN pnpm --filter @postpin-io/shared build:migrate \
	&& pnpm --filter @postpin-io/worker build

# --- Runtime ----------------------------------------------------------------------------------
# Debian, not Alpine: ffmpeg loads the GPU drivers at runtime, which are glibc libraries. The VA
# drivers come with the image (AMD and Intel); NVIDIA's are mounted by the NVIDIA Container
# Toolkit (docker run --gpus all). Without a GPU the worker encodes with x264.
FROM node:${NODE_VERSION}-trixie-slim AS runtime
ARG TARGETARCH
# npm is not needed at runtime. Intel's VA driver only exists for x86
RUN apt-get update \
	&& apt-get install -y --no-install-recommends tini ca-certificates mesa-va-drivers \
		$([ "$TARGETARCH" = amd64 ] && echo intel-media-va-driver) \
	&& rm -rf /var/lib/apt/lists/* /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx
# NVENC needs the "video" driver capability, which the toolkit leaves out by default
ENV NVIDIA_DRIVER_CAPABILITIES=compute,video,utility
COPY --from=ffmpeg /ffmpeg/ffmpeg /ffmpeg/ffprobe /usr/local/bin/
COPY --from=ffmpeg /ffmpeg/LICENSE.md /ffmpeg/BUILDCONF.txt /usr/local/share/ffmpeg/
WORKDIR /app
ENV NODE_ENV=production \
	MIGRATIONS_DIR=/app/migrations
COPY --from=build /app/packages/shared/dist/migrate.mjs ./migrate.mjs
COPY packages/shared/prisma/migrations ./migrations
COPY --from=build /app/packages/worker/dist packages/worker/dist
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY --chmod=755 packages/worker/docker-start.sh /usr/local/bin/worker-start.sh
COPY --chmod=755 packages/worker/docker-diagnose.sh /usr/local/bin/diagnose

ARG POSTPIN_VERSION
# the remote worker reports both to the server. Its id stays in the volume's folder also when it
# runs as root (rootless Docker with a GPU)
ENV POSTPIN_VERSION=${POSTPIN_VERSION} \
	POSTPIN_DOCKER=1 \
	POSTPIN_WORKER_DIR=/home/node/.config/postpin-worker
LABEL org.opencontainers.image.title="PostPin Worker" \
	org.opencontainers.image.description="PostPin media worker (ffmpeg transcoding, thumbnails, probing)" \
	org.opencontainers.image.source="https://github.com/PostPin-io/postpin" \
	org.opencontainers.image.version="${POSTPIN_VERSION}"

USER node
ENTRYPOINT ["/usr/bin/tini", "--", "entrypoint.sh"]
CMD ["worker-start.sh"]
