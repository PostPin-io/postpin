#!/usr/bin/env bash
# Copies the screenshots of the landing page from the docs repo into static/landing/ as WebP,
# its link preview image (og:image, rendered by the docs' screenshots/social.ts), and the
# editors' app icons from plugin-core.
# Web screenshots come in a light and a dark version (<name>-light.webp, <name>-dark.webp), so the
# page can follow the color scheme. Plugin screenshots only exist in dark, like the plugins.
# Rerun after the UI changed and the docs screenshots were regenerated.
#   scripts/landing-screenshots.sh [path to the docs repo, default ../../../PostPin-docs]
set -euo pipefail
cd "$(dirname "$0")/.."
command -v cwebp >/dev/null || { echo "needs cwebp (brew install webp)" >&2; exit 1; }
command -v magick >/dev/null || { echo "needs magick (brew install imagemagick)" >&2; exit 1; }

docs=${1:-../../../PostPin-docs}
src=$docs/static/img/screenshots
[ -d "$src" ] || { echo "no screenshots in $src" >&2; exit 1; }

out=static/landing
rm -rf "$out"
mkdir -p "$out"

# name width
web=(
	"review-marker 1600"
	"share-view 1600"
)
for entry in "${web[@]}"; do
	read -r name width <<<"$entry"
	cwebp -quiet -q 82 -resize "$width" 0 "$src/web/$name.png" -o "$out/$name-light.webp"
	cwebp -quiet -q 82 -resize "$width" 0 "$src/web/$name-dark.png" -o "$out/$name-dark.webp"
done

# source (in the docs) name width footer: PostPin Desktop's shots come in light and dark, the
# landing page shows the dark one like the plugin's.
# The panel shots are almost square. A `footer` (its height in source pixels, from its border line
# down) makes a shot 16:10 like the web shots: the panel keeps its top part and its footer, the
# empty middle goes, as in a lower window. 0 keeps the whole shot (the marker list fills it).
plugins=(
	"resolve-main resolve-main 1400 146"
	"protools-markers-dark protools-markers 1400 0"
)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for entry in "${plugins[@]}"; do
	read -r source name width footer <<<"$entry"
	file=$src/plugins/$source.png
	if [ "$footer" -gt 0 ]; then
		w=$(magick identify -format %w "$file")
		h=$((w * 10 / 16))
		magick "$file" \( -clone 0 -crop "${w}x$((h - footer))+0+0" \) \
			\( -clone 0 -gravity South -crop "${w}x${footer}+0+0" \) -delete 0 +repage -append \
			"$tmp/$name.png"
		file=$tmp/$name.png
	fi
	cwebp -quiet -q 82 -resize "$width" 0 "$file" -o "$out/$name.webp"
done

# Link preview image, 1200×630, as JPEG: not every link preview accepts WebP, and WhatsApp skips
# big images, which the PNG (~500 KB) gets close to.
magick "$docs/static/img/social-app.png" -quality 85 "$out/social.jpg"

# The editors' app icons, the same the plugins show: one per PLUGIN_PROGRAMS entry (its `icon`)
for icon in $(sed -n 's/^\t\ticon: "\(.*\)",$/\1/p' src/lib/plugin-programs.ts); do
	cp "../plugin-core/src/ui/logos/$icon.png" "$out/"
done

ls -l "$out"
