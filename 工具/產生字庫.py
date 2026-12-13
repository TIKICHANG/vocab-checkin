#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把上一層 data 資料夾的字庫轉成網頁版用的 JS 檔（唯讀讀取，不改原檔）。

字庫有更新時，在這個資料夾執行：python 產生字庫.py
產生：網頁版/data/words.js、網頁版/data/lexicon.js
做成 .js（而不是 .json）是為了直接雙擊 index.html 也能讀到字庫。
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
WEB = HERE.parent
SRC = WEB.parent / "data"
OUT = WEB / "data"
OUT.mkdir(exist_ok=True)

KEEP = ("word", "levels", "level", "ipa", "pos", "meaning", "example",
        "example_zh", "theme", "gept", "senior_level", "junior_tier",
        "academic")

bank = json.loads((SRC / "words_official.json").read_text(encoding="utf-8"))
slim = []
for item in bank:
    row = {k: item[k] for k in KEEP if item.get(k) not in (None, "", False)}
    if not row.get("levels"):
        row["levels"] = [item.get("level", "daily")]
    slim.append(row)

lexicon = {}
for path in sorted(SRC.glob("example_lexicon*.json")):  # 與 Python 版相同順序
    lexicon.update(json.loads(path.read_text(encoding="utf-8")))

def dump(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))

(OUT / "words.js").write_text(
    "// 自動產生，請勿手動修改（來源：data/words_official.json）\n"
    f"window.WORD_BANK={dump(slim)};\n", encoding="utf-8")
(OUT / "lexicon.js").write_text(
    "// 自動產生，請勿手動修改（來源：data/example_lexicon*.json）\n"
    f"window.LEXICON={dump(lexicon)};\n", encoding="utf-8")
print(f"字庫 {len(slim)} 筆、詞彙表 {len(lexicon)} 筆，已輸出到 {OUT}")
