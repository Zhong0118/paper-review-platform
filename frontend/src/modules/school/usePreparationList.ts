import { computed, ref, watch, type Ref } from 'vue'
import type { SchoolRow } from '@/api/adapters'
import { actionGroup, needsReview } from './preparation'

export function usePreparationList(rows: Ref<SchoolRow[]>, demo: boolean) {
  const work = ref(demo ? 'all' : 'school')
  const query = ref('')
  const batch = ref('')
  const flagged = ref(false)
  const ascending = ref(false)
  const page = ref(1)
  const size = 10
  const batches = computed(() => new Map(rows.value.map((row) => [row.batchId, row.batchName])))
  const matches = computed(() => {
    const keyword = query.value.trim().toLowerCase()
    return rows.value.filter(
      (row) =>
        (!batch.value || row.batchId === batch.value) &&
        (!flagged.value || needsReview(row)) &&
        (!keyword ||
          [
            row.id,
            row.studentId,
            row.studentName,
            row.title,
            row.discipline.code,
            row.discipline.name,
          ].some((value) => value.toLowerCase().includes(keyword))),
    )
  })
  const counts = computed(() => {
    const review = matches.value.filter((r) => actionGroup(r) === 'review').length
    const dispatch = matches.value.filter((r) => actionGroup(r) === 'dispatch').length
    return [
      { id: 'school', label: '待我办理', count: review + dispatch },
      { id: 'review', label: '待核验', count: review },
      { id: 'dispatch', label: '待送出', count: dispatch },
      { id: 'all', label: '全部论文', count: matches.value.length },
    ]
  })
  const filtered = computed(() => {
    const result = matches.value.filter((row) => {
      const stage = actionGroup(row)
      if (work.value === 'school') return stage === 'review' || stage === 'dispatch'
      return work.value === 'all' || work.value === stage
    })
    // Queue is already ordered by the server's precise update time.
    return ascending.value ? result.reverse() : result
  })
  const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / size)))
  const displayed = computed(() =>
    demo ? filtered.value : filtered.value.slice((page.value - 1) * size, page.value * size),
  )
  watch([batch, work, query, flagged, ascending], () => {
    page.value = 1
  })
  watch(pages, (max) => {
    page.value = Math.min(page.value, max)
  })
  const automatic = computed(() => ({
    pass: rows.value.filter((r) => r.autoConclusion === 'PASS').length,
    reviewRequired: rows.value.filter((r) => r.autoConclusion === 'REVIEW_REQUIRED').length,
    failed: rows.value.filter((r) => r.autoConclusion === 'FAIL').length,
  }))
  function reset() {
    batch.value = query.value = ''
    work.value = demo ? 'all' : 'school'
    ascending.value = flagged.value = false
    page.value = 1
  }
  function locate(id: string) {
    const index = filtered.value.findIndex((r) => r.id === id)
    if (index >= 0) page.value = Math.floor(index / size) + 1
  }
  return {
    work,
    query,
    batch,
    flagged,
    ascending,
    page,
    batches,
    counts,
    filtered,
    pages,
    displayed,
    automatic,
    reset,
    locate,
  }
}
