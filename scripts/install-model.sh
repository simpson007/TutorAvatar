#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
mkdir -p .runtime
file=.runtime/tutor.gguf
hash=6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e
verify() { echo "$hash  $1" | shasum -a 256 -c -; }
if [ -e "$file" ]; then
  verify "$file" || { echo '模型校验未通过，请先备份并移走原文件。'; exit 1; }
else
  echo '正在下载 Qwen2.5-1.5B-Instruct Q4_K_M，约 1.12 GB。'
  tmp=$(mktemp .runtime/qwen.XXXXXX)
  trap 'rm -f "$tmp"' EXIT
  curl -fL --retry 2 -o "$tmp" https://modelscope.cn/models/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/master/qwen2.5-1.5b-instruct-q4_k_m.gguf
  verify "$tmp"
  mv "$tmp" "$file"
fi
if [ ! -d local-model/node_modules/node-llama-cpp ]; then
  (cd local-model && npm ci --ignore-scripts --no-audit --no-fund)
fi
echo '已准备本地 AI 文件，重启课堂后选择“本地 AI”。'
