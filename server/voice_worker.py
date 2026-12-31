"""A private pipe to the optional MLX installation. No HTTP, audio files or downloads."""

import json
import os
import struct
import sys
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"
import mlx_whisper
import numpy as np


def main(path):
    if not path.is_dir():
        raise ValueError("Local model missing")
    while header := sys.stdin.buffer.read(4):
        (n,) = struct.unpack("<I", header)
        if not 0 < n <= 480000 or n % 2:
            break
        data = sys.stdin.buffer.read(n)
        if len(data) != n:
            break
        audio = np.frombuffer(data, dtype="<i2").astype(np.float32) / 32768
        result = mlx_whisper.transcribe(
            audio,
            path_or_hf_repo=str(path),
            language="zh",
            task="transcribe",
            temperature=0.0,
            condition_on_previous_text=False,
            verbose=None,
            initial_prompt="简体中文课堂提问。小数，比较大小，十分位，百分位，末尾补零。",
        )
        print(json.dumps(result["text"]), flush=True)
        del data, audio, result


if __name__ == "__main__":
    main(Path(sys.argv[1]))
