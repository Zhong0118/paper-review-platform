import type { ReviewBatch, StudentEligibility } from '@/api/schoolOperations'

export const batchStatusLabels: Record<ReviewBatch['status'], string> = {
  DRAFT: '草拟中',
  OPEN: '开放中',
  SUBMISSION_CLOSED: '已关闭新增',
  ARCHIVED: '已归档',
}

export function indexEligibilities(
  batches: Map<string, ReviewBatch>,
  rows: StudentEligibility[],
) {
  const studentBatches = new Map<string, Set<string>>()
  const openSeats = new Map<string, StudentEligibility>()
  for (const seat of rows) {
    const { student_membership_id: student, review_batch_id: batch } = seat
    const ids = studentBatches.get(student) ?? new Set<string>()
    ids.add(batch)
    studentBatches.set(student, ids)
    // 暂停资格仍占用开放批次，不能再分配另一个开放批次。
    if (batches.get(batch)?.status === 'OPEN') openSeats.set(student, seat)
  }
  return { studentBatches, openSeats }
}

type Batch = { id: string; name: string; code?: string }

export function batchLabels(rows: { review_batch?: Batch | null }[]) {
  const batches = new Map<string, Batch>()
  const names = new Set<string>()
  const repeated = new Set<string>()
  for (const { review_batch: batch } of rows) {
    if (!batch || batches.has(batch.id)) continue
    batches.set(batch.id, batch)
    if (names.has(batch.name)) repeated.add(batch.name)
    names.add(batch.name)
  }
  const labels = new Map<string, string>()
  for (const { id, name, code } of batches.values()) {
    labels.set(id, repeated.has(name) ? `${name}（${code || id.slice(0, 8)}）` : name)
  }
  return labels
}
