from io import BytesIO

import pytest
from pypdf import PdfReader
from pypdf.generic import IndirectObject, StreamObject
from reportlab.pdfgen import canvas

from app.modules.files.transform_worker import transform
from tests.pdf_samples import pdf_bytes


def redact(raw, *terms):
    plan = [{'page': 1, 'term': term} for term in terms]
    return transform([raw], 'REDACT', [plan], 1_000_000)


def test_rewrite_all_matches_without_retaining_source_stream():
    raw = pdf_bytes('题名 密文研究院 甲乙 密文研究院 学号2026', author='学生本人')
    rewritten = redact(raw, '密文研究', '研究院', '2026')
    result = PdfReader(BytesIO(rewritten))
    assert result.pages[0].extract_text().strip() == '题名 ＊＊＊＊＊ 甲乙 ＊＊＊＊＊ 学号****'
    assert not result.metadata
    # Look at every object, including streams no longer attached to the page.
    original = PdfReader(BytesIO(raw)).pages[0].get_contents().get_data()
    for number in result.xref[0]:
        obj = result.get_object(IndirectObject(number, 0, result))
        if isinstance(obj, StreamObject):
            assert original not in obj.get_data()
            assert '密文研究院'.encode('utf-16-be') not in obj.get_data()


def test_rewrite_english_only_on_the_selected_page():
    output = BytesIO()
    pdf = canvas.Canvas(output)
    for _ in range(2):
        pdf.drawString(50, 700, 'A Secret B Secret C')
        pdf.showPage()
    pdf.save()
    result = PdfReader(BytesIO(redact(output.getvalue(), 'Secret')))
    assert [p.extract_text().strip() for p in result.pages] == ['A ****** B ****** C', 'A Secret B Secret C']


def test_reject_missing_targets_and_unreliable_content():
    raw = pdf_bytes('题名 研究院')
    with pytest.raises(ValueError):
        redact(raw, '研究院', '另一所学校')
    with pytest.raises(ValueError):
        redact(pdf_bytes('研究院', image=True), '研究院')
    with pytest.raises(ValueError):
        transform([raw], 'REDACT', [[{'page': 2, 'term': '研究院'}]], 1_000_000)
