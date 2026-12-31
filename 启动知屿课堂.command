#!/bin/bash
set -eu
cd "$(dirname "$0")"
export PATH="/Applications/Docker.app/Contents/Resources/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
# Finder does not read interactive nvm shell setup.
if ! command -v node >/dev/null; then
  for bin in "$HOME"/.nvm/versions/node/v*/bin; do
    if [ -x "$bin/node" ]; then export PATH="$bin:$PATH"; fi
  done
fi
for cmd in node npm uv; do
  command -v "$cmd" >/dev/null || { echo "缺少 $cmd，请按 README 安装。"; exit 1; }
done
URL=http://127.0.0.1:5177
if curl -fs --max-time 2 "$URL/" | grep -q '知屿课堂' && curl -fs --max-time 2 "$URL/health/ready" >/dev/null; then
  echo "本地课堂已启动：$URL"
  open "$URL"
  exit 0
fi
if [ ! -x web/node_modules/.bin/vite ] || [ ! -d web/node_modules/pinyin-pro ] || [ ! -d web/node_modules/@ozymandiasthegreat/vad ]; then
  (cd web && npm ci)
fi
if [ -s .runtime/tutor.gguf ] && [ ! -d local-model/node_modules/node-llama-cpp ]; then
  (cd local-model && npm ci --ignore-scripts --no-audit --no-fund) || echo '本地 AI 依赖安装失败，仍可使用课件模式。'
fi
(cd server && uv sync --frozen && if [ ! -s media/clips.json ] || [ course.py -nt media/clips.json ] || [ prepare.py -nt media/clips.json ]; then .venv/bin/python prepare.py; fi)
if [ -f .runtime/library.env ]; then
  docker compose --env-file .runtime/library.env up -d --wait || echo 'Docker 未就绪，将使用基础课堂。'
fi
api=''; web=''
cleanup(){
  if [ -n "$web" ]; then kill "$web" 2>/dev/null || true; fi
  if [ -n "$api" ]; then kill "$api" 2>/dev/null || true; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM
(cd server && exec .venv/bin/python -m uvicorn app:app --host 127.0.0.1 --port 8767) & api=$!
(cd web && exec node node_modules/vite/bin/vite.js) & web=$!
for _ in {1..40}; do
  sleep .5
  if ! kill -0 "$api" 2>/dev/null || ! kill -0 "$web" 2>/dev/null; then echo '启动失败，请检查端口 5177 和 8767。'; exit 1; fi
  if curl -fs --max-time 1 "$URL/health/ready" >/dev/null; then
    echo "知屿课堂：$URL · 按 Ctrl+C 停止"
    open "$URL"
    wait "$web"
    exit 0
  fi
done
echo '服务未就绪，请查看上方日志。'; exit 1
