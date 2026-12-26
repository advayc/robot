"""Cache frozen, contextualized MiniLM states for efficient CPU training."""

import hashlib

import numpy as np
import onnxruntime as ort
from phrases import ALIASES, REFS, make
from sources import MODEL, ROOT
from tokenizers import Tokenizer

LENGTH = 32
HIDDEN = 384


def encode(texts, cache=True):
    key = hashlib.sha256(("v6\n" + "\n".join(texts)).encode()).hexdigest()[:20]
    path = ROOT / ".cache" / f"{key}.npz"
    if cache and path.exists():
        with np.load(path) as data:
            return data["vectors"], data["masks"], data["labels"]
    tok = Tokenizer.from_file(str(MODEL / "tokenizer.json"))
    tok.enable_truncation(max_length=LENGTH)
    tok.no_padding()
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 4
    opts.inter_op_num_threads = 1
    session = ort.InferenceSession(
        str(MODEL / "model_quint8_avx2.onnx"), sess_options=opts, providers=["CPUExecutionProvider"]
    )
    toks = tok.encode_batch(texts)
    vectors = np.zeros((len(toks), LENGTH, HIDDEN), np.float16)
    masks = np.zeros((len(toks), LENGTH), np.float32)
    labels = np.zeros((len(toks), LENGTH), np.int64)
    ids = np.zeros((len(toks), LENGTH), np.int64)
    for i, t in enumerate(toks):
        ids[i, : len(t.ids)] = t.ids
        masks[i, : len(t.ids)] = 1
        for j, word in enumerate(t.tokens):
            # Assign one label to the informative stem, never to the shared
            # suffix. The encoder embeds the whole sentence before this step.
            if word in ("far", "fur") and t.tokens[j + 1] == "##thest":
                word += "thest"
            if word in ("left", "right") and t.tokens[j + 1] == "##most":
                word += "most"
            key = ALIASES.get(word, word)
            if key in REFS:
                labels[i, j] = 1 + REFS.index(key)
    lengths = masks.sum(axis=1).astype(int)
    order = np.argsort(lengths)
    for a in range(0, len(order), 48):
        rows = order[a : a + 48]
        cols = lengths[rows].max()
        x = ids[rows, :cols]
        vectors[rows, :cols] = session.run(
            None,
            {
                "input_ids": x,
                "attention_mask": masks[rows, :cols].astype(np.int64),
                "token_type_ids": np.zeros_like(x),
            },
        )[0]
    if cache:
        path.parent.mkdir(parents=True, exist_ok=True)
        np.savez(path, vectors=vectors, masks=masks, labels=labels)
    return vectors, masks, labels


if __name__ == "__main__":
    from collections import Counter

    data = make()
    print("Training phrases", len(data), Counter(d.skill for d in data), flush=True)
    print(encode([d.phrase for d in data])[0].shape, flush=True)
