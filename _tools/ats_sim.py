"""ATS simulation for one CV PDF (gate G18). Usage: python -I ats_sim.py spec.json  ->  one JSON object on stdout.

It is NOT a commercial ATS: it is a deliberately plain parser that reads the PDF's text layer the way the common resume parsers do, with six
independent extractors, and checks that what comes out is what the CV source says. For every extractor it reports whether

  * the first line is the name and the e-mail and phone are findable,
  * the section headings are standalone lines, in the expected order,
  * every dated entry (employer, role, school, certification, talk) has its title AND its date on one line, in document order
    ("label | date"), so a parser that pairs a title with the date on its own line pairs them correctly,
  * every language ("Language — level") is on one line and every skill the CV lists is readable as plain words (no ligature characters, no split words).

Extractors: pdftotext -raw (text stream order), pdftotext -layout (visual columns), pdftotext default (poppler's reading order), pypdf,
PyMuPDF (sorted blocks) and pdfminer.six. Poppler's reading-order mode joins neighbouring lines of this font into one long line, so for it
("stream" mode) the entry must be found as the exact text "label | date" anywhere in the flattened text instead of on one line.

spec (written by verify/g18-ats.mjs from _cv/<lang>.json): pdf, name, email, phone, headings[{key,text}], entries[{kind,text}], languages[str], competencies[str]
"""
import json
import re
import subprocess
import sys
import warnings

warnings.filterwarnings("ignore")  # pdfminer pulls in `cryptography`, which warns about old Pythons on every import

import fitz  # PyMuPDF
from pdfminer.high_level import extract_text as miner_text
from pypdf import PdfReader


def poppler(*flags):
    def run(pdf):
        out = subprocess.run(["pdftotext", *flags, "-enc", "UTF-8", pdf, "-"], capture_output=True, check=True).stdout
        return out.decode("utf-8")
    return run


READERS = [
    ("pdftotext -raw", "lines", poppler("-raw")),
    ("pdftotext -layout", "lines", poppler("-layout")),
    ("pdftotext (reading order)", "stream", poppler()),
    ("pypdf", "lines", lambda pdf: "\n".join(p.extract_text() for p in PdfReader(pdf).pages)),
    ("PyMuPDF", "lines", lambda pdf: "\n".join(p.get_text("text", sort=True) for p in fitz.open(pdf))),
    ("pdfminer.six", "lines", miner_text),
]


def skill_terms(items):
    """'Python, data pipelines (batch, real-time and event-driven), AWS' -> ['Python', 'data pipelines', 'batch', 'real-time and event-driven', 'AWS']"""
    parts = [t.strip(" .") for t in re.split(r"[,()]", items)]
    return [t for t in parts if t]


def analyse(spec, text, mode):
    # [ \t] and not \s: a no-break space must stay what it is, so an entry glued with U+00A0 does not match its plain-space form
    lines = [re.sub(r"[ \t]+", " ", l).strip() for l in text.replace("\f", "\n").split("\n")]
    lines = [l for l in lines if l]
    flat = " ".join(lines)
    res = {"chars": len(flat), "firstLine": lines[0] if lines else ""}
    res["nameOk"] = bool(lines) and lines[0] == spec["name"]
    res["emailOk"] = spec["email"] in flat
    res["phoneOk"] = spec["phone"] in flat

    # headings: standalone lines (case-insensitive), in order
    pos, missing, disorder = -1, [], []
    for h in spec["headings"]:
        idx = next((i for i, l in enumerate(lines) if l.upper() == h["text"].upper()), -1)
        if idx < 0:
            missing.append(h["text"])
        elif idx < pos:
            disorder.append(h["text"])
        else:
            pos = idx
    res["headings"] = {"total": len(spec["headings"]), "missing": missing, "outOfOrder": disorder}

    # dated entries: "label | date" on one line (lines mode) / adjacent in the flattened text (stream mode), in document order
    cur, miss, disorder = 0, [], []
    for e in spec["entries"]:
        t = e["text"]
        if mode == "lines":
            hit = next((i for i in range(cur, len(lines)) if t in lines[i]), -1)
            anywhere = hit >= 0 or any(t in l for l in lines)
            if hit >= 0:
                cur = hit + 1
        else:
            hit = flat.find(t, cur)
            anywhere = hit >= 0 or t in flat
            if hit >= 0:
                cur = hit + len(t)
        if hit < 0:
            (disorder if anywhere else miss).append(t)
    res["entries"] = {"total": len(spec["entries"]), "missing": miss, "outOfOrder": disorder}

    # languages: each "Language — level" whole (on one line in lines mode), and the whole list still separated by "; "
    lost = [x for x in spec["languages"] if not (any(x in l for l in lines) if mode == "lines" else x in flat)]
    res["languages"] = {"total": len(spec["languages"]), "missing": lost}
    res["languagesOk"] = not lost and "; ".join(spec["languages"]) in flat
    plain = re.sub(r"(\w)- (?=[a-zà-ÿ])", r"\1-", flat).lower()  # a word the PDF broke after its hyphen reads as one word again
    terms = sorted({t for items in spec["competencies"] for t in skill_terms(items)})
    res["skills"] = {"total": len(terms), "missing": [t for t in terms if t.lower() not in plain]}
    return res


def main():
    spec = json.load(open(sys.argv[1], encoding="utf-8"))
    out = []
    for name, mode, read in READERS:
        try:
            r = analyse(spec, read(spec["pdf"]), mode)
        except Exception as ex:  # a reader that crashes on the PDF is itself a finding
            r = {"error": f"{type(ex).__name__}: {ex}"}
        r.update(reader=name, mode=mode)
        out.append(r)
    sys.stdout.buffer.write(json.dumps({"readers": out}, ensure_ascii=False).encode("utf-8"))


if __name__ == "__main__":
    main()
