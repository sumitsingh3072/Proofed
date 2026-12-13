"""Document date: text near the top first ("dated", "effective", "signed"),
then an LLM read of the first page, then the file name, then the upload date."""

from __future__ import annotations

import re
from datetime import date

from .. import llm

MONTHS = {m: i for i, m in enumerate(
    ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
     "november", "december"], start=1)}
MONTHS.update({k[:3]: v for k, v in list(MONTHS.items())})
MONTH_RE = r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"

DATE_PATTERNS = [
    (re.compile(rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+(?:day\s+of\s+)?{MONTH_RE}\.?,?\s+(\d{{4}})\b", re.I), "dmy"),
    (re.compile(rf"\b{MONTH_RE}\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?,?\s+(\d{{4}})\b", re.I), "mdy"),
    (re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b"), "iso"),
]
CUE = re.compile(r"\b(dated|effective(?:\s+date)?|signed|executed|entered into|as of|issued|last updated|version date)\b",
                 re.I)


def _to_date(m: re.Match, kind: str) -> date | None:
    try:
        if kind == "dmy":
            return date(int(m.group(3)), MONTHS[m.group(2).lower()[:3]], int(m.group(1)))
        if kind == "mdy":
            return date(int(m.group(3)), MONTHS[m.group(1).lower()[:3]], int(m.group(2)))
        return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except (ValueError, KeyError):
        return None


def find_dates(text: str) -> list[tuple[int, date]]:
    out = []
    for pat, kind in DATE_PATTERNS:
        for m in pat.finditer(text):
            d = _to_date(m, kind)
            if d and 1950 <= d.year <= 2100:
                out.append((m.start(), d))
    return sorted(out)


def from_text(text: str) -> date | None:
    top = text[:4000]
    dates = find_dates(top)
    for cue in CUE.finditer(top):
        for pos, d in dates:
            if 0 <= pos - cue.end() <= 80:
                return d
    return None


def from_filename(name: str) -> date | None:
    dates = find_dates(name.replace("_", " "))
    if dates:
        return dates[0][1]
    m = re.search(r"(20\d{2})[-_ ]?(\d{2})[-_ ]?(\d{2})", name)
    if m:
        try:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            return None
    return None


def from_llm(text: str, api_key: str | None) -> date | None:
    if not llm.available(api_key):
        return None
    try:
        r = llm.generate(
            "What date is this document dated, effective or signed? Reply as JSON "
            '{"date": "YYYY-MM-DD"} or {"date": null} if the text gives none.\n\n' + text[:3000],
            api_key=api_key, json_mode=True, max_tokens=60,
        )
        v = llm.parse_json(r.text).get("date")
        return date.fromisoformat(v) if v else None
    except Exception:
        return None


def extract(text: str, filename: str, api_key: str | None = None) -> tuple[date | None, str]:
    d = from_text(text)
    if d:
        return d, "text"
    d = from_llm(text, api_key)
    if d:
        return d, "llm"
    d = from_filename(filename)
    if d:
        return d, "filename"
    return None, "upload"
