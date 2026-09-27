#!/usr/bin/env bash
# Task 2 阻塞验证：建会话 + 用 Chromium 假麦克风打开 AudioWorklet 探针页。
#
# 为什么建会话和开浏览器要在同一条命令里：POST /api/sessions 会立刻打开真实阿里云
# WebSocket，闲置约 180 秒会被服务端断开，且后端没有重连逻辑。分两步做容易超时。
#
# 后端端口默认 8000，用 BASE 覆盖（例如 BASE=http://127.0.0.1:8010 ./probe_worklet.sh）。
# 注意：这个脚本用的是**假麦克风**，只验证 AudioWorklet 链路；要验证真实语音
# （Task 3 的 ASR delta）得去掉 --use-fake-device-for-media-stream 自己说话，
# 且手机端必须走 HTTPS —— http 下浏览器不提供麦克风接口。
set -euo pipefail

BASE="${BASE:-http://127.0.0.1:8000}"
CHROME="C:/Program Files/Google/Chrome/Application/chrome.exe"
CASE_ID="${CASE_ID:-case_art_closure}"

echo "→ 建会话 case_id=$CASE_ID"
RESP=$(curl -s -X POST "$BASE/api/sessions" \
  -H "Content-Type: application/json" \
  -d "{\"case_id\":\"$CASE_ID\"}")
echo "  $RESP"

SID=$(printf '%s' "$RESP" | sed -E 's/.*"session_id":"([^"]+)".*/\1/')
if [ -z "$SID" ] || [ "$SID" = "$RESP" ]; then
  echo "✗ 没解析出 session_id，后端是不是没起？" >&2
  exit 1
fi
echo "  session_id=$SID"

URL="$BASE/probe-worklet.html?session_id=$SID"
echo "→ 打开 $URL"
# 后台启动：GUI 程序在前台会一直占着 shell，把终端卡住
"$CHROME" --use-fake-device-for-media-stream --use-fake-ui-for-media-stream "$URL" &
disown 2>/dev/null || true

echo
echo "浏览器里点「开始采集」，然后核对三处："
echo "  1. init 消息 → 绿色「已收到 (sampleRate=48000)」"
echo "  2. worklet frames → 持续递增"
echo "  3. 本地已发 chunk → 持续递增"
echo
echo "然后回来看后端日志："
echo "  grep 'RECV audio_chunk' <后端输出文件> | tail -5"
