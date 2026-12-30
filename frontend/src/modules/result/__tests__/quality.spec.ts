import { expect, it } from 'vitest'
import type { SchoolResultChoice } from '@/api/results'
import { qualityFilters, qualityLabel, qualityMatches, qualitySummary, type QualityFilter } from '../quality'

function paper(id: string, quality?: SchoolResultChoice['quality']): SchoolResultChoice {
  return { id, quality, stage: 'COMPLETED', correction_state: null, allowed_actions: [],
    current_version: { title: id, discipline_name: null }, review_batch: { id: 'b', name: '春季', code: '01' } }
}

it('separates topic warnings from conclusion conflicts in the anonymous queue', () => {
  const item = paper('topic', { total: 80, outcome: 'PASS', check_codes: ['REVIEW_TOPIC_MISMATCH'] })
  expect(qualityLabel(item)).toBe('评语主题待核对')
  expect(qualityMatches(item, 'topic')).toBe(true)
  expect(qualitySummary([item]).counts).toMatchObject({ flagged: 1, topic: 1, conflict: 0 })
})

it('keeps unscored and unchecked results separate from zero scores and clean checks', () => {
  const missing = [paper('old'), paper('missing', null), paper('unknown', { total: null, outcome: null, check_codes: null })]
  expect(qualitySummary(missing)).toMatchObject({ scored: 0, average: null, counts: { unchecked: 3, clear: 0 } })
  expect(qualityLabel(missing[0]!)).toBe('未检测')
  const zero = paper('zero', { total: 0, outcome: 'FAIL', check_codes: [] })
  const rows = [...missing, zero, paper('a', { total: 77, outcome: 'REVISION_REQUIRED', check_codes: [] }),
    paper('b', { total: 90, outcome: 'PASS', check_codes: null })]
  expect(qualitySummary(rows)).toMatchObject({ scored: 3, average: 55.7,
    counts: { all: 6, FAIL: 1, REVISION_REQUIRED: 1, PASS: 1, unchecked: 4, clear: 2, flagged: 0 } })
  expect(qualityLabel(zero)).toBe('无提示')
})

it('groups check codes by paper and returns the same papers when filtering by a category', () => {
  const codes = ['SHORT_ISSUES', 'SHORT_OVERALL', 'ID_NUMBER_CANDIDATE', 'PHONE_CANDIDATE', 'EMAIL_CANDIDATE',
    'PRIVATE_CONTACT_REQUEST', 'REPEATED_SENTENCE', 'OWN_HISTORY_SIMILARITY', 'INAPPROPRIATE_WORDING', 'SUSPECTED_TYPO',
    'EXPLICIT_CONCLUSION_CONFLICT']
  const checked = (id: string, check_codes: string[]) => paper(id, { total: 82, outcome: 'PASS', check_codes })
  const mixed = checked('mixed', [...codes, ...codes])
  const unknown = checked('unknown', ['FUTURE_CODE'])
  const rows = [mixed, unknown, ...codes.map(code => checked(code, [code]))]
  const { counts } = qualitySummary(rows)
  expect(counts).toMatchObject({ all: 13, flagged: 13, conflict: 2, privacy: 5, repeated: 3, wording: 3, short: 3 })
  for (const key of Object.keys(qualityFilters) as QualityFilter[]) {
    expect(rows.filter(item => qualityMatches(item, key))).toHaveLength(counts[key])
  }
  expect(qualityLabel(mixed)).toBe('身份与联系 等5类')
  expect(qualityLabel(checked('two', ['SHORT_OVERALL', 'EXPLICIT_CONCLUSION_CONFLICT']))).toBe('结论不一致 等2类')
  expect(qualityLabel(unknown)).toBe('其他提示')
})
