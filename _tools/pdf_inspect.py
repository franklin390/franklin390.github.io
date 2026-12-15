"""Facts about a CV PDF that gate G7 needs, printed as one JSON object. Usage: python -I pdf_inspect.py file.pdf

Besides the usual structure (pages, fonts, tags, links) it measures the three things that break ATS parsers but that pdftotext hides:
  * ligatures      - characters U+FB00..U+FB06 in the text layer as pypdf reads it (pypdf/pdfminer do not expand "fi"/"fl", so "Airflow" would not match)
  * letterGap      - the widest gap between two letters of one word, in pt (tracked capitals extract as "E X P E R I E N C E" in pdfminer)
  * lineGap        - the widest horizontal gap between two pieces of text on the same baseline, in pt (a right-aligned date or a table cell is a
                     separate column to layout-based parsers, which then detach it from its title)
"""
import json
import sys
import unicodedata
import warnings

warnings.filterwarnings("ignore")  # the `cryptography` package warns about old Pythons on every import of pypdf
import fitz
from pypdf import PdfReader


def geometry(doc):
    max_letter, letter_ex = 0.0, ""
    max_line, line_ex = 0.0, ""
    for page in doc:
        pieces = []  # (baseline, x0, x1, text) of every non-blank run, whatever line or block the PDF put it in
        for block in page.get_text("rawdict")["blocks"]:
            for line in block.get("lines", []):
                for span in line["spans"]:
                    chars = span["chars"]
                    text = "".join(c["c"] for c in chars)
                    if text.strip():
                        pieces.append((round(span["origin"][1], 1), span["bbox"][0], span["bbox"][2], text))
                    for a, b in zip(chars, chars[1:]):
                        if a["c"].strip() and b["c"].strip():
                            gap = b["bbox"][0] - a["bbox"][2]
                            if gap > max_letter:
                                max_letter, letter_ex = gap, a["c"] + b["c"] + " in " + text[:24]
        pieces.sort()
        rows, row = [], []
        for piece in pieces:
            if row and abs(piece[0] - row[0][0]) > 2.0:
                rows.append(row)
                row = []
            row.append(piece)
        if row:
            rows.append(row)
        for r in rows:
            r.sort(key=lambda t: t[1])
            for a, b in zip(r, r[1:]):
                gap = b[1] - a[2]
                if gap > max_line:
                    max_line, line_ex = gap, a[3][-18:] + " <-> " + b[3][:18]
    return round(max_letter, 2), letter_ex, round(max_line, 1), line_ex


def main(path):
    doc = fitz.open(path)
    cat = doc.pdf_catalog()
    letter, letter_ex, line, line_ex = geometry(doc)
    text = "".join((p.extract_text() or "") for p in PdfReader(path).pages)
    # whitespace-like or invisible characters other than the plain space: pdftotext turns a no-break space into a space, pypdf/pdfminer do not
    odd = sorted({"U+%04X" % ord(c) for c in text if unicodedata.category(c) in ("Zs", "Zl", "Zp", "Cf", "Co", "Cs") and c != " "})
    out = {
        "pages": doc.page_count,
        "size": [round(doc[0].rect.width), round(doc[0].rect.height)],
        "meta": doc.metadata,
        "lang": doc.xref_get_key(cat, "Lang")[1],
        "tagged": doc.xref_get_key(cat, "StructTreeRoot")[0] != "null",
        "fonts": [[f[3], f[1]] for p in doc for f in p.get_fonts(full=True)],
        "links": [l.get("uri") for p in doc for l in p.get_links() if l.get("uri")],
        "chars": sum(len(p.get_text()) for p in doc),
        "images": sum(len(p.get_images()) for p in doc),
        "ligatures": sum(1 for c in text if 0xFB00 <= ord(c) <= 0xFB06),
        "oddChars": odd,
        "letterGap": letter,
        "letterEx": letter_ex,
        "lineGap": line,
        "lineEx": line_ex,
    }
    print(json.dumps(out))


if __name__ == "__main__":
    main(sys.argv[1])
