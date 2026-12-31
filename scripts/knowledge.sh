#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
umask 077
mkdir -p .runtime/bge
if [ ! -f .runtime/library.env ]; then
  echo "TA_PASSWORD=$(openssl rand -hex 24)" >.runtime/library.env
fi
docker compose --env-file .runtime/library.env up -d --wait
base=https://hf-mirror.com/Xenova/bge-small-zh-v1.5/resolve/75c43b069aac4d136ba6bc1122f995fedcfd2781
asset(){
  local file=.runtime/bge/$1
  if [ ! -s "$file" ]; then
    curl -fL --max-time 300 --retry 2 "$base/$2" -o "$file.part"
    echo "$3  $file.part" | LC_ALL=C shasum -a256 -c -
    mv "$file.part" "$file"
  fi
  echo "$3  $file" | LC_ALL=C shasum -a256 -c -
}
asset tokenizer.json tokenizer.json 48cea5d44424912a6fd1ea647bf4fe50b55ab8b1e5879c3275f80e339e8fae26
asset model.onnx onnx/model_quantized.onnx 15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc
