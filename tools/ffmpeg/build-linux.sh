#!/usr/bin/env bash
# Builds the Linux ffmpeg in an Alpine container, so it links musl statically (see build.sh):
#   tools/ffmpeg/build-linux.sh linux-x64     # on an x86_64 machine (or with emulation)
#   tools/ffmpeg/build-linux.sh linux-arm64   # on an arm64 machine, e.g. an Apple Silicon Mac
set -euo pipefail
PLATFORM=${1:?linux-x64 or linux-arm64}
case $PLATFORM in
  linux-x64) DOCKER_PLATFORM=linux/amd64 ;;
  linux-arm64) DOCKER_PLATFORM=linux/arm64 ;;
  *) echo "unknown platform $PLATFORM" >&2; exit 1 ;;
esac
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
# its own work folder: build.sh unpacks the sources afresh, which must not hit a build running on
# the host at the same time
docker run --rm --platform "$DOCKER_PLATFORM" -v "$ROOT:/src" -w /src \
  -e WORK=/src/tools/ffmpeg/.work-linux -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" \
  alpine:3.22 sh -euc '
    apk add --no-cache bash build-base nasm pkgconf perl nodejs curl linux-headers coreutils >/dev/null
    tools/ffmpeg/build.sh '"$PLATFORM"'
    chown -R "$HOST_UID:$HOST_GID" tools/ffmpeg/out tools/ffmpeg/.work-linux
  '
