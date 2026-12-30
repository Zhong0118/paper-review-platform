import pytest

from tests.helpers import accepted_task, auth
from tests.test_review import VALID_DRAFT


MUSIC = {
    **VALID_DRAFT,
    'overallComment': '论文围绕贝多芬晚期作品展开分析，比较不同时期弦乐四重奏录音中速度标记的选择，清楚说明了演奏技巧和历史传统的联系，相关论点有一定说服力。结论：建议通过。',
    'issues': '弦乐四重奏样本的选择标准缺少说明，录音版本也需要标注。',
    'revisionAdvice': '请列出小提琴录音的采样年份和版本。',
}


def test_topic_clues_distinguish_an_unrelated_subject_from_generic_feedback():
    from app.modules.review.comment_relevance import compare_topic

    title = '边缘计算中的多尺度建模与实验分析'
    status, finding = compare_topic(MUSIC, title)
    assert status == 'NO_SHARED_TERMS'
    assert MUSIC[finding['field']][finding['start']:finding['end']] == '贝多芬晚期作品'
    assert compare_topic(VALID_DRAFT, title) == ('INSUFFICIENT_TERMS', None)
    assert compare_topic(MUSIC, '') == ('UNAVAILABLE', None)
    related = {**MUSIC, 'overallComment': '本文围绕边缘计算展开研究。'}
    assert compare_topic(related, title) == ('SHARED_TERMS', None)
    assert compare_topic(MUSIC, title + '。本章的算例以贝多芬晚期作品为研究对象。') == ('SHARED_TERMS', None)
    generic = {**VALID_DRAFT, 'overallComment': '本文以严谨的方法论证观点。建议补充对照。'}
    assert compare_topic(generic, title) == ('INSUFFICIENT_TERMS', None)
    english = {**VALID_DRAFT, 'overallComment': 'This paper examines Baroque orchestration.'}
    assert compare_topic(english, title)[0] == 'NO_SHARED_TERMS'
    assert compare_topic(english, title + ' — BAROQUE ERA') == ('SHARED_TERMS', None)


def test_only_verified_page_text_contributes_to_topic_evidence(tmp_path):
    from hashlib import sha256
    from types import SimpleNamespace
    from app.modules.review.comment_relevance import _check_document
    from tests.pdf_samples import pdf_bytes

    path = tmp_path / 'anonymous.pdf'
    document = SimpleNamespace(storage_key=str(path), purpose='anonymous', content_type='application/pdf')

    def check(data):
        path.write_bytes(data)
        document.size_bytes = len(data)
        document.sha256 = sha256(data).hexdigest()
        return _check_document(MUSIC, '边缘计算的应用', document, False)

    report, warning = check(pdf_bytes('以贝多芬的既有作品说明音频编码'))
    assert warning is None and report['status'] == 'SHARED_TERMS'
    report, warning = check(pdf_bytes('音频编码测试', author='贝多芬'))
    assert report['pages_checked'] == 1 and warning['code'] == 'REVIEW_TOPIC_MISMATCH'
    report, warning = check(pdf_bytes(blank=True))
    assert report['pages_checked'] == 0 and warning['code'] == 'REVIEW_TOPIC_MISMATCH'
    path.unlink()
    report, warning = _check_document(MUSIC, '', document, False)
    assert report['status'] == 'UNAVAILABLE' and warning is None


@pytest.mark.asyncio
async def test_review_checks_topic_without_disclosing_the_material(client, seed):
    expert, _, task = await accepted_task(client, seed)
    url = f'/api/v1/expert-tasks/{task}/review-checks'
    check = await client.post(url, headers=auth(expert), json={'payload': MUSIC})
    assert check.status_code == 200, check.text
    report = check.json()['data']
    assert [f['code'] for f in report['findings']] == ['REVIEW_TOPIC_MISMATCH']
    assert report['relevance']['pages_checked'] == 1
    assert '不含身份信息' not in check.text and '论文提交门禁' not in check.text
    endpoint = f'/api/v1/expert/tasks/{task}:submit-final'
    refused = await client.post(endpoint, headers=auth(expert), json=MUSIC)
    assert refused.status_code == 409 and refused.json()['code'] == 'CHECK_ACK_REQUIRED'
    ack = {key: report[key] for key in ('rule_version', 'payload_hash')}
    ack['codes'] = ['REVIEW_TOPIC_MISMATCH']
    submitted = await client.post(endpoint, headers=auth(expert), json={**MUSIC, 'check_ack': ack})
    assert submitted.status_code == 200 and submitted.json()['data']['total'] == 80
    assert (await client.post(url, headers=auth(expert), json={'payload': MUSIC})).status_code == 404
