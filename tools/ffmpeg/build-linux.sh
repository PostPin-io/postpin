#!/usr/bin/env bash
# Builds the Linux ffmpeg in manylinux_2_28 (AlmaLinux 8, glibc 2.28), so it runs on every distro
# with that glibc or newer and can load the GPU drivers (see build.sh):
#   tools/ffmpeg/build-linux.sh linux-x64     # on an x86_64 machine (or with emulation)
#   tools/ffmpeg/build-linux.sh linux-arm64   # on an arm64 machine, e.g. an Apple Silicon Mac
set -euo pipefail
PLATFORM=${1:?linux-x64 or linux-arm64}
case $PLATFORM in
  linux-x64) DOCKER_PLATFORM=linux/amd64; ARCH=x86_64 ;;
  linux-arm64) DOCKER_PLATFORM=linux/arm64; ARCH=aarch64 ;;
  *) echo "unknown platform $PLATFORM" >&2; exit 1 ;;
esac
# pinned: a new manylinux image may bring another compiler
IMAGE=quay.io/pypa/manylinux_2_28_$ARCH:2026.12.09-1
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
# its own work folder: build.sh unpacks the sources afresh, which must not hit a build running on
# the host at the same time
docker run --rm --platform "$DOCKER_PLATFORM" -v "$ROOT:/src" -w /src \
  -e WORK=/src/tools/ffmpeg/.work-linux -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" \
  "$IMAGE" bash -euc '
    dnf -y -q --enablerepo=powertools install nasm >/dev/null
    dnf -y -q module install nodejs:20/minimal >/dev/null
    # meson and ninja newer than AlmaLinux 8 has, for libva and libdrm
    /opt/python/cp312-cp312/bin/pip install -q meson==1.9.1 ninja==1.13.0
    export PATH=/opt/python/cp312-cp312/bin:$PATH
    tools/ffmpeg/build.sh '"$PLATFORM"'
    chown -R "$HOST_UID:$HOST_GID" tools/ffmpeg/out tools/ffmpeg/.work-linux
  '
