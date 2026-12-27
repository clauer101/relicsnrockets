#!/usr/bin/env bash
# Contact sheet of moments of the film: promo/siege/sheet.sh <dir> <cols> <width> <t> [<t> ...]   (from web/)
set -e
dir=$1; cols=$2; width=$3; shift 3
rm -f "$dir"/*.jpg
node promo/siege/still.mjs "$dir" "$@" 2>&1 | grep -vE "log \[siege\] (land|fortress|siege|forest|crowd|borin|[0-9]+ trees)" || true
ff=$(node -e "import('./promo/lib/tools.mjs').then(m=>console.log(m.FFMPEG))")
n=$(ls "$dir"/*.jpg | wc -l)
for f in "$dir"/*.jpg; do echo "file '$(basename "$f")'"; done > "$dir/list.txt"
"$ff" -v error -y -f concat -safe 0 -i "$dir/list.txt" -vf "scale=$width:-1,tile=${cols}x$(( (n + cols - 1) / cols ))" -frames:v 1 "$dir/../sheet.jpg"
