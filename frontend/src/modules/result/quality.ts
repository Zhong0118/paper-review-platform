import type { SchoolResultChoice } from '@/api/results'

export const qualityFilters = {
  all: '全部', flagged: '有提示', conflict: '结论不一致', privacy: '身份与联系',
  topic: '评语主题待核对',
  repeated: '评语相似', wording: '错词与措辞', short: '评语偏短', unchecked: '未检测', clear: '无提示',
  PASS: '通过', REVISION_REQUIRED: '修改后通过', FAIL: '不通过',
}
export type QualityFilter = keyof typeof qualityFilters

// Order also determines the first hint in the compact table label.
const checkGroups = {
  privacy: ['PHONE_CANDIDATE', 'ID_NUMBER_CANDIDATE', 'EMAIL_CANDIDATE', 'PRIVATE_CONTACT_REQUEST'],
  conflict: ['EXPLICIT_CONCLUSION_CONFLICT'],
  topic: ['REVIEW_TOPIC_MISMATCH'],
  repeated: ['REPEATED_SENTENCE', 'OWN_HISTORY_SIMILARITY'],
  wording: ['SUSPECTED_TYPO', 'INAPPROPRIATE_WORDING'],
  short: ['SHORT_OVERALL', 'SHORT_ISSUES'],
}
const groups = Object.keys(checkGroups) as (keyof typeof checkGroups)[]
const knownCodes = new Set(Object.values(checkGroups).flat())

function checkFilters(codes?: string[] | null): [QualityFilter, ...QualityFilter[]] {
  if (!codes) return ['unchecked']
  if (!codes.length) return ['clear']
  return ['flagged', ...groups.filter(key => checkGroups[key].some(code => codes.includes(code)))]
}

export function qualityMatches(item: SchoolResultChoice, filter: QualityFilter): boolean {
  return filter === 'all' || item.quality?.outcome === filter || checkFilters(item.quality?.check_codes).includes(filter)
}

export function qualityLabel(item: SchoolResultChoice): string {
  const codes = item.quality?.check_codes
  const [status, first, ...rest] = checkFilters(codes)
  if (status !== 'flagged') return qualityFilters[status]
  if (!first) return '其他提示'
  const count = 1 + rest.length + (codes?.some(code => !knownCodes.has(code)) ? 1 : 0)
  return qualityFilters[first] + (count > 1 ? ` 等${count}类` : '')
}

export function qualitySummary(items: SchoolResultChoice[]) {
  const counts = Object.fromEntries(Object.keys(qualityFilters).map(key => [key, 0])) as Record<QualityFilter, number>
  counts.all = items.length
  let sum = 0
  let scored = 0
  for (const { quality } of items) {
    if (quality?.total != null) {
      sum += quality.total
      scored++
    }
    if (quality?.outcome) counts[quality.outcome]++
    for (const filter of checkFilters(quality?.check_codes)) counts[filter]++
  }
  return { counts, scored, average: scored ? Math.round(sum * 10 / scored) / 10 : null }
}
