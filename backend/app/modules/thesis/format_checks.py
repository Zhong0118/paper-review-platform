"""Advisory checks against a school's versioned anonymous PDF requirements."""
from typing import Annotated, Self
from hashlib import sha256
import unicodedata

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from app.modules.files.pdf import PdfInspection
from app.modules.thesis.detector import normalized


def format_code(tenant_id, version):
    # Identifies a rule version. Access always requires a tenant-bound session.
    return 'FMT-' + sha256(f'{tenant_id}:{version}'.encode()).hexdigest()[:12].upper()


class FormatRules(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    min_pages: int | None = Field(default=None, ge=1, le=1000)
    max_pages: int | None = Field(default=None, ge=1, le=1000)
    require_a4: bool = False
    required_texts: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=40)]] = Field(
        default_factory=list, max_length=10)

    @field_validator('required_texts')
    @classmethod
    def distinct_texts(cls, values):
        seen = set()
        for value in values:
            key = normalized(value).casefold()
            if not key or any(unicodedata.category(c) in ('Cc', 'Cs') for c in value):
                raise ValueError('必含文字不能只有空白或包含控制字符')
            if key in seen:
                raise ValueError('必含文字不能重复')
            seen.add(key)
        return values

    @model_validator(mode='after')
    def ordered_limits(self) -> Self:
        if self.min_pages and self.max_pages and self.min_pages > self.max_pages:
            raise ValueError('最少页数不能大于最多页数')
        return self


def format_report(inspection: PdfInspection, rules: FormatRules) -> dict:
    pages = inspection['pages']
    issues = []
    count = len(pages)
    if rules.min_pages and count < rules.min_pages:
        issues.append(dict(kind='PAGE_COUNT', message=f'共 {count} 页，至少需要 {rules.min_pages} 页', pages=[], uncertain=False))
    if rules.max_pages and count > rules.max_pages:
        issues.append(dict(kind='PAGE_COUNT', message=f'共 {count} 页，最多允许 {rules.max_pages} 页', pages=[], uncertain=False))

    if rules.require_a4:
        mismatches, unknown = [], []
        for page in pages:
            dimensions = page['paper_mm']
            if dimensions is None:
                unknown.append(page['page_number'])
            else:
                short, long = sorted(dimensions)
                if abs(short - 210) > 2 or abs(long - 297) > 2:
                    mismatches.append(page['page_number'])
        if mismatches:
            issues.append(dict(kind='PAPER_SIZE', message='纸张尺寸不符合 A4 要求', pages=mismatches, uncertain=False))
        if unknown:
            issues.append(dict(kind='PAPER_SIZE', message='无法读取纸张尺寸，请人工核对', pages=unknown, uncertain=True))

    if rules.required_texts:
        texts = [normalized(page['text']).casefold() for page in pages]
        uncertain = any(page['uncertain'] for page in pages)
        for term in rules.required_texts:
            target = normalized(term).casefold()
            if not any(target in text for text in texts):
                message = f'部分页面文字提取不完整，请人工核对“{term}”' if uncertain else f'正文未检出“{term}”'
                issues.append(dict(kind='REQUIRED_TEXT', message=message, pages=[], uncertain=uncertain))
    return {'rules': rules.model_dump(), 'issues': issues}
