"""Synthetic top-1 regression against the local demo course (no LLM)."""

import json
import sys
from pathlib import Path
from time import perf_counter

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from library import library

cases = [
    ("比较小数时先看哪一位？", "比较小数时先看哪一位"),
    ("为什么小数末尾可以补零？", "小数的性质与末尾补零"),
    ("为什么要对齐小数点？", "对齐小数点"),
    ("小数位数多就大吗？", "位数越多就越大吗"),
    ("小数中哪一位表示角？", "小数和人民币"),
    ("明天南京天气如何？", None),
    ("太阳距离地球多远？", None),
    ("小松鼠最喜欢吃什么？", None),
]

if __name__ == "__main__":
    library.start()
    if not library.ready:
        raise SystemExit("请先运行 scripts/knowledge.sh")
    failures = 0
    for q, expected in cases:
        start = perf_counter()
        ref = library.search(q)
        elapsed = round((perf_counter() - start) * 1000, 1)
        actual = ref["locator"].split(" · ")[0] if ref else None
        failures += actual != expected
        print(
            json.dumps(
                dict(query=q, expected=expected, actual=actual, ms=elapsed),
                ensure_ascii=False,
            )
        )
    sys.exit(int(failures > 0))
