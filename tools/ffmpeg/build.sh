#!/usr/bin/env bash
# Builds a minimal static ffmpeg + ffprobe for one platform into out/<platform>/.
#   tools/ffmpeg/build.sh macos-arm64    # on an Apple Silicon Mac
#   tools/ffmpeg/build.sh macos-x64      # same Mac, cross compiled; needs nasm
#   tools/ffmpeg/build.sh windows-x64    # on Linux; needs mingw-w64, nasm, cmake
#   tools/ffmpeg/build.sh linux-x64      # in manylinux_2_28 (glibc 2.28); needs nasm, meson, ninja
#   tools/ffmpeg/build.sh linux-arm64    # the same on arm64 (the worker's Docker image)
# The Linux builds run in a container from any machine with Docker: tools/ffmpeg/build-linux.sh <platform>
set -euo pipefail
# Runs with macOS's bash 3.2 too (GitHub's runners): there, "${empty[@]}" fails under set -u, so the
# arrays that may be empty expand as ${name[@]+"${name[@]}"}
PLATFORM=${1:?platform}
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=${WORK:-$HERE/.work}
OUT=$HERE/out/$PLATFORM
SRC=$WORK/src
PREFIX=$WORK/prefix-$PLATFORM
JOBS=$(getconf _NPROCESSORS_ONLN)
source "$HERE/configure-flags.sh"
mkdir -p "$SRC" "$PREFIX" "$OUT"

v() { node -p "require('$HERE/versions.json').$1"; }

# Downloads a pinned source once and unpacks it to $SRC/<name>
fetch() {
  local name=$1 url sha file
  url=$(v "$name.url"); sha=$(v "$name.sha256"); file=$SRC/$(basename "$url")
  [ -f "$file" ] || curl -fsSL -o "$file" "$url"
  # Alpine has sha256sum, macOS shasum
  if command -v sha256sum >/dev/null; then echo "$sha  $file" | sha256sum -c - >/dev/null
  else echo "$sha  $file" | shasum -a 256 -c - >/dev/null; fi
  rm -rf "$SRC/$name" && mkdir "$SRC/$name"
  tar xf "$file" -C "$SRC/$name" --strip-components 1
}

case $PLATFORM in
  macos-arm64)
    export MACOSX_DEPLOYMENT_TARGET=12.0
    X264_HOST=(); FF_CROSS=(); EXTRA=("${MACOS_FLAGS[@]}"); EXE= ;;
  macos-x64)
    export MACOSX_DEPLOYMENT_TARGET=12.0
    export CC="clang -arch x86_64"
    X264_HOST=(--host=x86_64-apple-darwin --extra-cflags="-arch x86_64" --extra-ldflags="-arch x86_64")
    FF_CROSS=(--enable-cross-compile --arch=x86_64 --target-os=darwin --cc="clang -arch x86_64")
    EXTRA=("${MACOS_FLAGS[@]}"); EXE= ;;
  windows-x64)
    CROSS=x86_64-w64-mingw32-
    X264_HOST=(--host=x86_64-w64-mingw32 --cross-prefix=$CROSS --enable-win32thread)
    FF_CROSS=(--enable-cross-compile --arch=x86_64 --target-os=mingw32 --cross-prefix=$CROSS
              --pkg-config=pkg-config --extra-ldflags="-static -static-libgcc")
    EXTRA=("${WINDOWS_FLAGS[@]}"); EXE=.exe ;;
  linux-x64|linux-arm64)
    want=$([ "$PLATFORM" = linux-x64 ] && echo x86_64 || echo aarch64)
    [ "$(uname -sm)" = "Linux $want" ] || { echo "$PLATFORM builds on $want Linux" >&2; exit 1; }
    # Everything static but glibc, which stays a shared library: the GPU drivers (NVIDIA's
    # libcuda, the VA drivers) are glibc libraries that ffmpeg loads at runtime, which a fully
    # static binary can't. Built against the old glibc 2.28 of manylinux_2_28, it runs on every
    # distro since about 2019 (Debian 10, Ubuntu 18.10, RHEL 8), like Node itself. Not on Alpine
    ldd --version 2>&1 | grep -q "GNU libc" || { echo "$PLATFORM builds with glibc, see build-linux.sh" >&2; exit 1; }
    X264_HOST=(); FF_CROSS=(--extra-ldflags="-static-libgcc"); EXTRA=(${LINUX_FLAGS[@]+"${LINUX_FLAGS[@]}"}); EXE= ;;
  *) echo "unknown platform $PLATFORM" >&2; exit 1 ;;
esac

fetch x264
(cd "$SRC/x264" && ./configure --prefix="$PREFIX" --enable-static --disable-cli --enable-pic ${X264_HOST[@]+"${X264_HOST[@]}"} \
  && make -j"$JOBS" && make install)

if [ "$PLATFORM" = windows-x64 ]; then
  fetch zlib
  (cd "$SRC/zlib" && make -f win32/Makefile.gcc PREFIX=$CROSS -j"$JOBS" \
    && make -f win32/Makefile.gcc install PREFIX=$CROSS BINARY_PATH="$PREFIX/bin" \
         INCLUDE_PATH="$PREFIX/include" LIBRARY_PATH="$PREFIX/lib")
elif [ "$PLATFORM" = linux-x64 ] || [ "$PLATFORM" = linux-arm64 ]; then
  # the pinned zlib, not whatever libz.a the build machine has
  fetch zlib
  (cd "$SRC/zlib" && ./configure --prefix="$PREFIX" --static && make -j"$JOBS" && make install)
  # TLS for https; the static libraries only, without the programs and tests
  fetch mbedtls
  (cd "$SRC/mbedtls" && make -j"$JOBS" lib && mkdir -p "$PREFIX/include" "$PREFIX/lib" \
    && cp -R include/mbedtls include/psa "$PREFIX/include/" && cp library/*.a "$PREFIX/lib/")
fi
if [ "$PLATFORM" = windows-x64 ] || [ "$PLATFORM" = linux-x64 ] || [ "$PLATFORM" = linux-arm64 ]; then
  # header-only: ffmpeg loads the NVIDIA driver (nvEncodeAPI64.dll, libnvidia-encode.so.1) at
  # runtime, machines without one just lack it. The header version sets the oldest driver NVENC
  # works with: 12.1 needs 530 (Linux) / 531 (Windows), what Debian 12/13 and Ubuntu 22.04+ ship;
  # 13.0 would need 570. Proxies use none of the newer features
  fetch nvcodec
  make -C "$SRC/nvcodec" PREFIX="$PREFIX" install
fi
if [ "$PLATFORM" = windows-x64 ]; then
  # AMF (AMD) and QSV (Intel): ffmpeg loads the vendor's runtime from the graphics driver at
  # runtime (amfrt64.dll; libvpl's dispatcher finds Intel's libmfx-gen.dll), machines without one
  # just lack the encoder. AMF is header-only, 1.5.2 the oldest ffmpeg 9.1 takes. libvpl, static,
  # is only that dispatcher
  fetch amf
  mkdir -p "$PREFIX/include" && rm -rf "$PREFIX/include/AMF" && cp -R "$SRC/amf/AMF" "$PREFIX/include/"
  fetch libvpl
  (cd "$SRC/libvpl" && cmake -S . -B build -DCMAKE_SYSTEM_NAME=Windows \
      -DCMAKE_C_COMPILER=${CROSS}gcc -DCMAKE_CXX_COMPILER=${CROSS}g++ -DCMAKE_RC_COMPILER=${CROSS}windres \
      -DCMAKE_INSTALL_PREFIX="$PREFIX" -DCMAKE_INSTALL_LIBDIR=lib -DCMAKE_BUILD_TYPE=Release \
      -DBUILD_SHARED_LIBS=OFF -DBUILD_TESTS=OFF -DBUILD_EXAMPLES=OFF -DINSTALL_EXAMPLES=OFF \
    && cmake --build build -j"$JOBS" && cmake --install build)
  # the dispatcher is C++, which its .pc leaves out; -static in FF_CROSS links it in
  sed -i 's/^Libs.private:.*$/Libs.private: -lstdc++/' "$PREFIX/lib/pkgconfig/vpl.pc"
fi
if [ "$PLATFORM" = linux-x64 ] || [ "$PLATFORM" = linux-arm64 ]; then
  # VAAPI, static: libva loads the system's VA driver (radeonsi for AMD, iHD for Intel) at runtime
  # from the usual folders of Debian/Ubuntu, Fedora/RHEL and Arch. libdrm only for libva-drm, none
  # of its GPU-specific parts
  MESON=(--prefix="$PREFIX" --libdir=lib --buildtype=release --default-library=static)
  fetch libdrm
  (cd "$SRC/libdrm" && meson setup build "${MESON[@]}" \
      -Dintel=disabled -Dradeon=disabled -Damdgpu=disabled -Dnouveau=disabled -Dvmwgfx=disabled \
      -Domap=disabled -Dexynos=disabled -Dfreedreno=disabled -Dtegra=disabled -Dvc4=disabled \
      -Detnaviv=disabled -Dcairo-tests=disabled -Dman-pages=disabled -Dvalgrind=disabled \
      -Dtests=false -Dinstall-test-programs=false \
    && ninja -C build install)
  triplet=$([ "$PLATFORM" = linux-x64 ] && echo x86_64 || echo aarch64)-linux-gnu
  # with the tarball's autotools: its meson always builds shared libraries
  fetch libva
  (cd "$SRC/libva" && PKG_CONFIG_PATH="$PREFIX/lib/pkgconfig" ./configure --prefix="$PREFIX" \
      --enable-static --disable-shared --disable-x11 --disable-glx --disable-wayland --disable-docs \
      --with-drivers-path="/usr/lib/$triplet/dri:/usr/lib64/dri:/usr/lib/dri:/usr/local/lib/dri" \
    && make -j"$JOBS" && make install)
  # its .pc files only know the shared libraries, which bring their dependencies along
  echo "Libs.private: -ldl" >> "$PREFIX/lib/pkgconfig/libva.pc"
  echo "Requires.private: libdrm" >> "$PREFIX/lib/pkgconfig/libva-drm.pc"
fi

fetch ffmpeg
(cd "$SRC/ffmpeg" && PKG_CONFIG_PATH="$PREFIX/lib/pkgconfig" ./configure \
  --prefix="$PREFIX" --pkg-config-flags=--static \
  --extra-cflags="-I$PREFIX/include" --extra-ldflags="-L$PREFIX/lib" \
  ${FF_CROSS[@]+"${FF_CROSS[@]}"} "${COMMON_FLAGS[@]}" ${EXTRA[@]+"${EXTRA[@]}"} \
  && make -j"$JOBS")

cp "$SRC/ffmpeg/ffmpeg$EXE" "$SRC/ffmpeg/ffprobe$EXE" "$OUT/"
case $PLATFORM in
  windows-x64) ${CROSS}strip "$OUT"/*.exe ;;
  *) strip "$OUT/ffmpeg" "$OUT/ffprobe" ;;
esac
if [ "$PLATFORM" = windows-x64 ]; then
  # a Windows binary doesn't run here: write what -buildconf would print, from config.h
  { echo "  configuration:"
    sed -n 's/^#define FFMPEG_CONFIGURATION "\(.*\)"$/\1/p' "$SRC/ffmpeg/config.h" | tr ' ' '\n' | sed '/^$/d; s/^/    /'
  } > "$OUT/BUILDCONF.txt"
else
  "$OUT/ffmpeg" -hide_banner -buildconf > "$OUT/BUILDCONF.txt"
fi
[ -s "$OUT/BUILDCONF.txt" ] || { echo "BUILDCONF.txt is empty" >&2; exit 1; }
ls -l "$OUT"
