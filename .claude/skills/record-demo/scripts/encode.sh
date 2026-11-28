#!/usr/bin/env bash
# record.mjs の録画（<out>/raw.webm）から README 用の GIF と MP4 を書き出す。
#
# 使い方: encode.sh <out> [start] [end]
#   start  切り出し開始（秒）。既定は meta.json の startOffset - 0.3
#          （startOffset は壁時計で測った値で、動画の時刻とは 1 秒弱ずれることがある）
#   end    切り出し終了（秒）。既定は動画の長さ - 0.3
#
# 書き出すもの:
#   <out>/demo.gif    README 用（幅 960、12fps）
#   <out>/demo.mp4    確認・共有用
#   <out>/sheet.png   開始・終了付近と途中のコマを並べた一覧（切り出し位置の確認用）
set -euo pipefail

out="$1"
raw="$out/raw.webm"
[ -f "$raw" ] || { echo "$raw がありません" >&2; exit 1; }
command -v ffmpeg >/dev/null || { echo "ffmpeg がありません（brew install ffmpeg）" >&2; exit 1; }

offset=$(node -e "console.log(require(process.argv[1]).startOffset)" "$out/meta.json")
width=$(node -e "console.log(require(process.argv[1]).width)" "$out/meta.json")
height=$(node -e "console.log(require(process.argv[1]).height)" "$out/meta.json")
duration=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$raw")
start="${2:-$(node -e "console.log(Math.max(0, $offset - 0.3).toFixed(2))")}"
end="${3:-$(node -e "console.log(($duration - 0.3).toFixed(2))")}"
echo "start=$start end=$end (raw duration $duration)"

# 上端 30px はウィンドウのタイトルバー（"[Extension Development Host] ..."）なので切り落とす。
crop="crop=${width}:$((height - 30)):0:30"

ffmpeg -v error -y -ss "$start" -to "$end" -i "$raw" -vf "$crop" \
  -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -movflags +faststart -an "$out/demo.mp4"

ffmpeg -v error -y -i "$out/demo.mp4" \
  -vf "fps=12,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle" \
  "$out/demo.gif"

# コマ一覧: 先頭、終わり直前、その間を均等に 10 コマ（計 12 コマ、3 列）
len=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$out/demo.mp4")
tmp=$(mktemp -d)
inputs=()
for i in $(seq 0 11); do
  t=$(node -e "const L=$len,i=$i; console.log((i===0?0.1:i===11?L-0.15:L*i/11).toFixed(2))")
  ffmpeg -v error -y -ss "$t" -i "$out/demo.mp4" -frames:v 1 -vf scale=480:-1 "$tmp/f$i.png"
  inputs+=(-i "$tmp/f$i.png")
done
ffmpeg -v error -y "${inputs[@]}" -filter_complex \
  "xstack=inputs=12:layout=0_0|w0_0|w0+w0_0|0_h0|w0_h0|w0+w0_h0|0_h0+h0|w0_h0+h0|w0+w0_h0+h0|0_h0+h0+h0|w0_h0+h0+h0|w0+w0_h0+h0+h0" \
  "$out/sheet.png"
rm -r "$tmp"

ls -la "$out/demo.gif" "$out/demo.mp4" "$out/sheet.png"
echo "length: ${len}s"
