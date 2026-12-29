import type { ExpertTaskRow } from '@/api/expertTasks'
import { beijingTime } from '@/api/taskTiming'

/** 专家本人看到的任务。学校论文编号与内部人员标识不进入此模型。 */
export interface ExpertTaskItem {
  id: string
  status: ExpertTaskRow['status']
  anonymousId: string
  anonymousTitle: string
  discipline: { code: string; name: string }
  acceptBy?: string
  reviewDays?: number
  dueAt: string
  dueIso?: string
  extensionStatus?: ExpertTaskRow['extension_status']
  overdue: boolean
  correctionPending?: boolean
  allowedActions?: ExpertTaskRow['allowed_actions']
  abstract?: string
  matchNote?: string
  templateNote?: string
  fee?: number
  feeNote?: string
}

export function toExpertTask(row: ExpertTaskRow): ExpertTaskItem {
  return {
    id: row.id,
    status: row.status,
    anonymousId: row.anonymous_id || row.id.slice(0, 8),
    anonymousTitle: row.anonymous_title || '匿名论文',
    discipline: { code: row.discipline_code ?? '', name: row.discipline_name ?? '' },
    acceptBy: beijingTime(row.deadline?.accept_due_at),
    reviewDays: row.review_days,
    dueAt: beijingTime(row.deadline?.review_due_at),
    dueIso: row.deadline?.review_due_at ?? undefined,
    extensionStatus: row.extension_status,
    overdue: row.deadline?.overdue ?? false,
    correctionPending: row.correction_required === true,
    allowedActions: row.allowed_actions ?? [],
  }
}
