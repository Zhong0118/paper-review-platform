"""Deterministic metadata/tag ranking, independent of assignment permissions."""
from app.modules.thesis.paper_keywords import fingerprint, normalize


def rank_candidate(metadata: dict, expert: dict) -> dict:
    texts=[normalize(metadata.get(field) or '') for field in ('title','abstract')]
    directions=sorted({normalize(tag) for tag in expert.get('research_directions') or [] if normalize(tag)})
    keywords={normalize(tag) for tag in metadata.get('keywords') or [] if normalize(tag)}
    expert_keywords = {normalize(tag) for tag in expert.get('keywords') or [] if normalize(tag)}
    matched_keywords=sorted(keywords & expert_keywords)
    # Only credited tags enter match_reasons, so the explanation always sums to the score.
    matched_directions=[tag for tag in directions if any(tag in text for text in texts)][:5]
    reasons=[{'kind':'research_direction','tag':tag,'points':3} for tag in matched_directions]
    reasons += [{'kind':'keyword','tag':tag,'points':2} for tag in matched_keywords[:5]]
    # Existing metadata takes precedence. Never award the same PDF term twice.
    pdf = set(metadata.get('pdf_keyword_hashes') or [])
    if pdf:
        credited = set(matched_directions) | set(matched_keywords)
        for kind, tags, remaining, points in (
            ('research_direction', directions, 5 - len(matched_directions), 3),
            ('keyword', sorted(expert_keywords), 5 - len(matched_keywords), 2),
        ):
            for tag in tags:
                if remaining <= 0:
                    break
                if tag not in credited and fingerprint(tag) in pdf:
                    reasons.append({'kind': kind, 'tag': tag, 'points': points, 'source': 'anonymous_pdf'})
                    credited.add(tag)
                    remaining -= 1

    # Keep supporting evidence separate from the score used for invitation restrictions.
    code = metadata.get('discipline_code')
    secondary = {normalize(item['name']): item['name'] for item in expert.get('secondary_disciplines') or []
                 if code and item['discipline_code'] == code and normalize(item['name'])}
    credited = {reason['tag'] for reason in reasons}
    secondary_hits = {tag for tag in secondary if tag in keywords or any(tag in text for text in texts)} - credited
    direction_hits = keywords.intersection(directions) - credited - secondary_hits
    return {'match_score':sum(item['points'] for item in reasons),
            'match_rule_version':'expert-rank-v2' if pdf else 'expert-rank-v1','match_reasons':reasons,
            'secondary_disciplines': sorted(secondary.values()),
            'secondary_matches': sorted(secondary_hits), 'direction_keyword_matches': sorted(direction_hits)}


def candidate_order(item: dict) -> tuple:
    supporting = len(item['secondary_matches']) + len(item['direction_keyword_matches'])
    return (not item['hard_allowed'], -item['match_score'], -supporting, item['workload']['total'], item['expert_id'])
