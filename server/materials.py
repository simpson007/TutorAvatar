"""Course-scoped ingestion, embedding and ranking. No network model calls."""

import io
import re
import unicodedata
from pathlib import Path
from threading import Lock

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
SEED = ROOT / "server/materials/小数的大小比较.md"


def sections(filename, raw):
    if filename.lower().endswith(".pdf"):
        from pypdf import PdfReader

        try:
            pdf = PdfReader(io.BytesIO(raw))
            if pdf.is_encrypted or len(pdf.pages) > 50:
                raise ValueError
            for i, page in enumerate(pdf.pages):
                yield f"第 {i + 1} 页", page.extract_text()
        except Exception as exc:
            raise ValueError("请上传不超过 50 页的未加密文字版 PDF。") from exc
        return
    if not filename.lower().endswith((".md", ".txt")):
        raise ValueError("支持 PDF、Markdown 和 TXT 文件。")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeError as exc:
        raise ValueError("请保存为 UTF-8 编码后导入。") from exc
    heading = "正文"
    lines = []
    for line in text.splitlines():
        match = re.match(r"^#{1,6}\s+(.+)", line)
        if match:
            yield heading, "\n".join(lines)
            heading = match[1].strip()[:90]
            lines = []
        else:
            lines.append(line)
    yield heading, "\n".join(lines)


def split(filename, raw):
    if len(raw) > 5 * 1024**2 or not raw:
        raise ValueError("请上传非空文件，大小不超过 5 MB。")
    result = []
    for title, text in sections(filename, raw):
        text = re.sub(r"\s+", " ", text.replace("\0", "")).strip()
        part = 1
        while text:
            end = len(text)
            if end > 320:
                end = max(text.rfind(c, 120, 320) for c in "。！？；!? ") + 1 or 320
            quote = text[:end].strip()
            if quote:
                result.append((f"{title} · 段 {part}", quote))
            text = text[end:].strip()
            part += 1
            if len(result) > 160:
                raise ValueError("超过 160 个片段，请拆分教材。")
    if not result:
        raise ValueError("没有提取到正文，扫描版 PDF 请先做文字识别。")
    return result


class Encoder:
    def __init__(self):
        import onnxruntime as ort
        from tokenizers import Tokenizer

        folder = ROOT / ".runtime/bge"
        self.tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=512)
        self.tokenizer.enable_padding()
        opt = ort.SessionOptions()
        opt.intra_op_num_threads = 2
        self.session = ort.InferenceSession(
            str(folder / "model.onnx"), opt, providers=["CPUExecutionProvider"]
        )
        self.lock = Lock()

    def encode(self, texts):
        result = []
        for start in range(0, len(texts), 8):
            with self.lock:
                tokens = self.tokenizer.encode_batch(texts[start : start + 8])
                ids = np.asarray([t.ids for t in tokens], dtype=np.int64)
                mask = np.asarray([t.attention_mask for t in tokens], dtype=np.int64)
                out = self.session.run(
                    None,
                    dict(input_ids=ids, attention_mask=mask, token_type_ids=np.zeros_like(ids)),
                )[0][:, 0]
            out = out / np.linalg.norm(out, axis=1, keepdims=True)
            result.extend(out.tolist())
        return result


def terms(text):
    text = unicodedata.normalize("NFKC", text).lower()
    words = set()
    for token in re.findall(r"[\u3400-\u9fff]+|[a-z]+|\d+(?:\.\d+)?", text):
        if token[0] >= "\u3400":
            words.update(token[i : i + 2] for i in range(len(token) - 1))
        else:
            words.add(token)
    return words - {
        "什么",
        "怎么",
        "为什么",
        "如何",
        "为什",
        "请问",
        "教材",
        "里的",
        "的是",
        "一下",
        "可以",
        "多少",
        "哪些",
        "一个",
        "解释",
        "知识",
        "根据",
        "中的",
    }


def rerank(query, rows):
    keys = terms(query)
    ranked = []
    for row in rows:
        overlap = keys & set(row["terms"])
        lexical = len(overlap) / max(1, len(keys))
        title = len(keys & terms(row["locator"])) / max(1, len(keys))
        semantic = row["similarity"]
        if not overlap and semantic < 0.78:
            continue
        if semantic < 0.48 and lexical < 0.45:
            continue
        score = 0.65 * semantic + 0.27 * lexical + 0.08 * title
        ranked.append((score, row))
    if not ranked:
        return None
    best = max(ranked, key=lambda r: r[0])[1]
    return dict(ref_id="1", **{k: best[k] for k in ("document_id", "title", "locator", "quote")})
