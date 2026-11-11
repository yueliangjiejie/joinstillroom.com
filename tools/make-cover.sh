#!/usr/bin/env bash
# 一键生成产品封面 1280×720（真实场景截图，不是 AI 合成图）
# 用法：bash temple/tools/make-cover.sh
# 产物：temple/public/cover-1280x720.png
# 原理：自动起本地服务 → headless Chrome 进场景、隐藏 UI → 2 倍像素截图 → sips 缩回 1280×720

set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${PORT:-8091}"
# 第二个参数可选：day / dusk / night / dawn（默认按当前真实时间），例：bash make-cover.sh night
TIME="${1:-}"
QUERY="lang=zh"
[ -n "$TIME" ] && QUERY="lang=zh&time=$TIME"
RAW="/tmp/stillroom-cover-2x.png"
OUT="$ROOT/public/cover-1280x720.png"
LOG="/tmp/stillroom-cover-server.log"

echo "== temple: $ROOT"

if curl -s --noproxy '*' -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/"; then
  echo "== 复用已在运行的本地服务 :$PORT"
  STARTED=0
else
  echo "== 启动本地服务 :$PORT（日志 $LOG）"
  ( cd "$ROOT" && PORT="$PORT" PERSIST=0 node server.js >"$LOG" 2>&1 & echo $! > /tmp/stillroom-cover.pid )
  STARTED=1
  for _ in $(seq 1 60); do
    if curl -s --noproxy '*' -o /dev/null --max-time 1 "http://127.0.0.1:$PORT/"; then break; fi
    sleep 0.25
  done
fi

if ! curl -s --noproxy '*' -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/"; then
  echo "[x] 服务没起来，看日志：$LOG"
  [ -f /tmp/stillroom-cover.pid ] && kill "$(cat /tmp/stillroom-cover.pid)" 2>/dev/null
  exit 1
fi

node "$ROOT/tools/og-shot.mjs" "$RAW" "http://127.0.0.1:$PORT/?${QUERY}" 1280 720 2
CODE=$?

if [ "$STARTED" -eq 1 ] && [ -f /tmp/stillroom-cover.pid ]; then
  kill "$(cat /tmp/stillroom-cover.pid)" 2>/dev/null
  rm -f /tmp/stillroom-cover.pid
fi

if [ "$CODE" -ne 0 ]; then
  echo "[x] 截图失败（退出码 $CODE）"
  exit "$CODE"
fi

sips -z 720 1280 "$RAW" --out "$OUT" >/dev/null || { echo "[x] sips 缩放失败"; exit 3; }
echo "== 已生成：$OUT"
sips -g pixelWidth -g pixelHeight "$OUT"
