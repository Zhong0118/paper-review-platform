"""Bounded matching evidence from explicit keyword lines in the anonymous PDF."""
from hashlib import sha256
import re
import unicodedata


def normalize(value: str) -> str:
    return unicodedata.normalize('NFKC', value).strip().lower()


def fingerprint(term: str) -> str:
    return sha256(normalize(term).encode()).hexdigest()


def keyword_fingerprints(pages: list[dict]) -> list[str]:
    # Never index arbitrary prose, author lines, filenames or document properties.
    terms = set()
    for page in pages[:8]:
        if page['uncertain']:
            continue
        for line in page['text'][:12000].splitlines():
            match = re.fullmatch(r'(?:关\s*键\s*[词字]|key\s*words?)\s*:\s*(.{2,400})', normalize(line))
            if not match:
                continue
            for part in re.split(r'[,;、]', match[1]):
                term = part.strip().rstrip('。.')
                if 2 <= len(term) <= 64 and any(c.isalpha() for c in term):
                    terms.add(fingerprint(term))
                    if len(terms) == 20:
                        return sorted(terms)
    return sorted(terms)
