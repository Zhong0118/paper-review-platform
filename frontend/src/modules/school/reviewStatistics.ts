import type { BatchScores, ReviewBreakdown, ReviewCounts } from '@/api/dashboard'

export type Axis = 'college' | 'discipline'

export function totals(rows: ReviewBreakdown[]) {
  const counts: ReviewCounts = {
    sent: 0, waiting: 0, invited: 0, in_review: 0, submitted: 0,
    published: 0, passed: 0, revision_required: 0, failed: 0,
  }
  const keys = Object.keys(counts) as (keyof ReviewCounts)[]
  for (const row of rows) {
    for (const key of keys) counts[key] += row[key]
  }
  const classified = counts.passed + counts.revision_required + counts.failed
  return { ...counts, classified }
}

export function groups(rows: ReviewBreakdown[], axis: Axis) {
  const buckets = new Map<string, ReviewBreakdown[]>()
  for (const row of rows) {
    const key = (axis === 'college' ? row.college_id : row.discipline_code) || 'unknown'
    const bucket = buckets.get(key)
    if (bucket) bucket.push(row)
    else buckets.set(key, [row])
  }
  return Array.from(buckets, ([key, items]) => {
    const first = items[0]!
    const label = axis === 'college' ? first.college_name : first.discipline_name
    const code = axis === 'discipline' ? first.discipline_code : null
    return { key, label: label || '待归类', code, items, ...totals(items) }
  }).sort((a, b) => b.sent - a.sent || a.label.localeCompare(b.label, 'zh-CN'))
}

const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 })
export function rate(count: number, base: number) {
  return base ? percent.format(count / base) : '—'
}

// Only complete releases from the same approved rule contribute to the dimension totals.
export function combineScores(batches: BatchScores[], batchId: string) {
  const bands = new Map<number, BatchScores['bands'][number]>()
  const dimensions = new Map<string, BatchScores['dimensions'][number]>()
  let scored = 0, scoreSum = 0, complete = 0
  for (const row of batches) {
    if (batchId && batchId !== row.batch_id) continue
    scored += row.scored
    scoreSum += row.score_sum
    complete += row.complete
    for (const band of row.bands) {
      const previous = bands.get(band.min)
      bands.set(band.min, { ...band, count: (previous?.count ?? 0) + band.count })
    }
    for (const item of row.dimensions) {
      const previous = dimensions.get(item.key)
      dimensions.set(item.key, { ...item, score_sum: (previous?.score_sum ?? 0) + item.score_sum })
    }
  }
  return { scored, scoreSum, complete, bands: [...bands.values()], dimensions: [...dimensions.values()] }
}
