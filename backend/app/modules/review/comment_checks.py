"""Deterministic, advisory-only checks. Offsets refer to unmodified Unicode text."""
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import unicodedata

from app.core.exceptions import AppError
from app.modules.review.rules import outcome_for_total, validate_rule_snapshot

TEXT_FIELDS = ('recommendation', 'strengths', 'issues', 'revisionAdvice', 'overallComment')
CONCLUSIONS = {'建议通过': 'PASS', '不通过': 'FAIL', '建议修改': 'REVISION_REQUIRED', '修改后通过': 'REVISION_REQUIRED'}
ENTRY_TYPES = {
    'typo': ('SUSPECTED_TYPO', '疑似错别字，请核对原文'),
    'wording': ('INAPPROPRIATE_WORDING', '措辞可能不当，请核对'),
    'contact': ('PRIVATE_CONTACT_REQUEST', '可能涉及私下联系，请核对'),
}
IDENTITY_PATTERNS = (
    ('EMAIL_CANDIDATE', r'(?<![a-zA-Z0-9._%+-])[a-zA-Z0-9._%+-]{1,64}[@＠](?:[a-zA-Z0-9-]{1,63}\.)+[A-Za-z]{2,63}(?![A-Za-z0-9-])',
     '疑似邮箱地址，请核对是否泄露联系方式'),
    ('PHONE_CANDIDATE', r'(?<!\d)1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)', '疑似手机号，请核对是否泄露身份或联系方式'),
    ('ID_NUMBER_CANDIDATE', r'(?<![\dA-Za-z])\d{6}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?![\dA-Za-z])', '疑似身份证号格式，请核对是否泄露身份信息'),
)


def canonical_payload(payload):
    from app.modules.review.service import ReviewPayload
    return ReviewPayload.model_validate(payload).model_dump()


def text_fields(payload):
    for field in TEXT_FIELDS:
        yield field, payload.get(field, '')
    for key, value in sorted(payload.get('evaluations', {}).items()):
        yield f'evaluations.{key}', value


def validate_size(payload):
    fields = list(text_fields(payload))
    if any(len(value) > 10000 for _, value in fields) or sum(len(value) for _, value in fields) > 30000:
        raise AppError('VALIDATION_FAILED', 422, '每个评语字段最多10000个字符，合计最多30000个字符')


def _validate_dictionary(data):
    def nonempty(value):
        return isinstance(value, str) and bool(value.strip())

    if not nonempty(data['version']) or len(data['version']) > 64 or not isinstance(data['entries'], list):
        raise ValueError('invalid dictionary')
    seen = set()
    for entry in data['entries']:
        category, pattern = entry['category'], entry['pattern']
        exceptions = entry.get('exceptions', [])
        if (entry['code'] != ENTRY_TYPES[category][0] or not nonempty(pattern)
                or not nonempty(entry['suggestion']) or pattern in seen
                or not isinstance(exceptions, list) or not all(nonempty(e) for e in exceptions)):
            raise ValueError('invalid or duplicate entry')
        seen.add(pattern)
    conclusions = data['conclusions']
    if not isinstance(conclusions, dict) or not conclusions or any(
        not nonempty(k) or v not in CONCLUSIONS.values() for k, v in conclusions.items()
    ):
        raise ValueError('invalid conclusions')
    similarity = data['similarity']
    if (not nonempty(similarity['version']) or not isinstance(similarity['templates'], list)
            or not all(nonempty(t) for t in similarity['templates'])):
        raise ValueError('invalid comparison rules')


def load_dictionary():
    try:
        data = json.loads((Path(__file__).resolve().parents[3] / 'data/review-checks-v1.json').read_text())
        _validate_dictionary(data)
        return data
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise AppError('CHECK_UNAVAILABLE', 503, '评语检查暂不可用，请稍后重试') from exc


def payload_hash(payload, rule_version):
    data = {'payload': canonical_payload(payload), 'rule_version': rule_version}
    return hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()


def check_comment(payload: dict, rule_snapshot: dict, dictionary: dict) -> list[dict]:
    payload = canonical_payload(payload)
    validate_size(payload)
    rule = validate_rule_snapshot(rule_snapshot)
    total = sum(payload[d['key']] for d in rule['dimensions'])
    outcome = outcome_for_total(rule, total)
    conclusions = dictionary.get('conclusions', CONCLUSIONS)
    recommendation = payload.get('recommendation', '').strip()
    selected = conclusions.get(recommendation)
    findings = []

    def warn(code, field, start, end, message, suggestion=None, *, related=None):
        findings.append(dict(code=code, field=field, start=start, end=end, message=message,
                             suggestion=suggestion, severity='WARN'))
        if related:
            findings[-1]['related'] = related

    for field, minimum in (('overallComment', 50), ('issues', 20)):
        value = payload[field]
        if len(re.sub(r'\s', '', value)) < minimum:
            warn('SHORT_OVERALL' if field == 'overallComment' else 'SHORT_ISSUES', field, 0, len(value),
                 f'少于{minimum}个非空白字符，请核对意见是否充分具体')
    first_occurrence = {}
    for field, value in text_fields(payload):
        quoted = bytearray(len(value))
        for quote in re.finditer(r'“[^”]*(?:”|$)|「[^」]*(?:」|$)|"[^"]*(?:"|$)|‘[^’]*(?:’|$)', value):
            quoted[quote.start():quote.end()] = b'\x01' * len(quote.group())
        for match in re.finditer(r'[^。！？!?；;\n]+', value):
            raw = match.group()
            sentence = raw.strip()
            if not sentence:
                continue
            start = match.start() + len(raw) - len(raw.lstrip())
            normalized = ''.join(unicodedata.normalize('NFKC', sentence).split())
            if len(normalized) >= 20:
                end = start + len(sentence)
                if normalized in first_occurrence:
                    warn('REPEATED_SENTENCE', field, start, end, '同份评语出现重复长句，请核对',
                         related=first_occurrence[normalized])
                else:
                    first_occurrence[normalized] = {'field': field, 'start': start, 'end': end}
            # A question about a possible recommendation isn't a declared decision.
            if value[match.end():match.end() + 1] in ('?', '？'):
                continue
            # Match only a complete conclusion, optionally introduced by a standalone label.
            label = re.match(r'(?:评审结论|评阅结论|结论)\s*[:：]\s*', sentence)
            offset = label.end() if label else 0
            phrase = sentence[offset:]
            conclusion = conclusions.get(phrase)
            if not conclusion or quoted[start]:
                continue
            conflicts = []
            if conclusion != outcome['code']:
                conflicts.append(f"{total} 分对应的「{outcome['label']}」档位")
            if field != 'recommendation' and selected and conclusion != selected:
                conflicts.append(f"已选建议「{recommendation}」")
            if conflicts:
                warn('EXPLICIT_CONCLUSION_CONFLICT', field, start + offset, start + len(sentence),
                     '此结论与' + '、'.join(conflicts) + '不一致，请核对')
        for code, pattern, message in IDENTITY_PATTERNS:
            for match in re.finditer(pattern, value):
                warn(code, field, match.start(), match.end(), message)
        for entry in dictionary['entries']:
            pattern = entry['pattern']
            exceptions = [(m.start(), m.end()) for phrase in entry.get('exceptions', []) if phrase
                          for m in re.finditer(re.escape(phrase), value)]
            for match in re.finditer(re.escape(pattern), value):
                category = entry['category']
                if category in ('typo', 'wording') and quoted[match.start()]:
                    continue
                if not any(start <= match.start() and match.end() <= end for start, end in exceptions):
                    warn(entry['code'], field, match.start(), match.end(), ENTRY_TYPES[category][1], entry.get('suggestion'))
    return findings


def review_report(payload, rule_snapshot, *, dictionary=None):
    dictionary = dictionary if dictionary is not None else load_dictionary()
    # Bind the actual configuration as well as the named engine and scoring versions.
    config_hash = hashlib.sha256(json.dumps(dictionary, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:16]
    version = f"{dictionary['version']}:{rule_snapshot['version']}:{config_hash}"
    return {'payload_hash': payload_hash(payload, version), 'rule_version': version,
            'findings': check_comment(payload, rule_snapshot, dictionary),
            'checked_at': datetime.now(timezone.utc).isoformat(), 'status': 'COMPLETE',
            'coverage': {'dictionary_version': dictionary['version'], 'dictionary_entries': len(dictionary['entries']),
                         'category_counts': dict(Counter(e['category'] for e in dictionary['entries'])),
                         'description': dictionary.get('source', '')}}


def confirm_checks(payload, rule_snapshot, ack, actor_id, *, report=None):
    report = report if report is not None else review_report(payload, rule_snapshot)
    counts = Counter(f['code'] for f in report['findings'])
    if (counts and not ack) or (ack is not None and (ack.get('payload_hash') != report['payload_hash']
                   or ack.get('rule_version') != report['rule_version']
                   or set(ack.get('codes', [])) != set(counts))):
        raise AppError('CHECK_ACK_REQUIRED', 409, '请检查当前评语并确认全部提示后再提交')
    summary = {'payload_hash': report['payload_hash'], 'rule_version': report['rule_version'],
            'codes': sorted(counts), 'counts': dict(counts), 'confirmed_by': str(actor_id),
            'confirmed_at': report['checked_at']}
    if 'similarity' in report:
        summary['similarity'] = {key: value for key, value in report['similarity'].items() if key != 'matches'}
    return summary


async def preview_checks(session, user, payload, *, task_id=None, correction_id=None):
    from app.modules.dispatch.service import get_task_for_expert
    from app.modules.dispatch.models import ReviewRound
    from app.modules.review.models import ReviewCorrectionRequest
    from app.modules.review.service import validate_for_submit
    from app.modules.thesis.models import Thesis
    hidden = AppError('RESOURCE_NOT_FOUND', 404, '资源不存在或不可见')
    if correction_id:
        correction = await session.get(ReviewCorrectionRequest, correction_id)
        if correction is None or correction.status != 'APPROVED':
            raise hidden
        task_id = correction.task_id
    task = await get_task_for_expert(session, user, task_id)
    round_ = await session.get(ReviewRound, task.round_id)
    thesis = await session.get(Thesis, task.thesis_id)
    if (round_ is None or thesis is None or round_.thesis_version_id != thesis.current_version_id
        or (correction_id and (task.status != 'SUBMITTED' or round_.status == 'CANCELLED'
                              or thesis.stage not in ('RESULT_PROCESSING', 'COMPLETED')))
        or (not correction_id and (task.status != 'IN_REVIEW' or thesis.stage != 'UNDER_REVIEW' or round_.status != 'ACTIVE'))):
        raise hidden
    validate_for_submit(payload, round_.rule_snapshot)
    from app.modules.review.comment_similarity import checked_report
    return await checked_report(session, user, task, round_, payload.model_dump())


def anonymous_summary(summary):
    if summary is None:
        return None
    result = {key: summary[key] for key in ('rule_version', 'codes', 'counts', 'confirmed_at')}
    # Only the expert's acknowledgement is bound to their private history.
    fingerprint = (summary.get('similarity') or {}).get('fingerprint')
    if fingerprint:
        result['rule_version'] = result['rule_version'].removesuffix(':' + fingerprint)
    else:
        # Before the public projection stripped it, cached replies retained only this suffix.
        result['rule_version'] = re.sub(r':[0-9a-f]{64}$', '', result['rule_version'])
    return result
