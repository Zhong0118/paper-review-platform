import type { ThesisDetail } from '@/api/theses'
import type { SchoolRow } from '@/api/adapters'

export type Command = 'check' | 'PASS' | 'REJECT' | 'dispatch' | 'terminate'
export type Decision = 'PASS' | 'REJECT'
export interface ReviewDraft {
  key: string
  decision?: Decision
  PASS: string
  REJECT: string
  returnReportId?: string
  terminate: string
}

export function fileBinding(detail: ThesisDetail | null) {
  const version = detail?.current_version
  if (!version) return ''
  const files = version.files.map((f) => f.purpose + ':' + f.file_id).sort()
  return [version.id, version.content_revision, ...files].join('/')
}

export function actionGroup(row: Pick<SchoolRow, 'stage' | 'dispatchConfirmed'>) {
  if (row.stage === 'PREPARING') return 'review'
  if (row.stage === 'READY_FOR_DISPATCH') return row.dispatchConfirmed ? 'sent' : 'dispatch'
  if (row.stage === 'DRAFT') return 'draft'
  if (row.stage === 'RESULT_PROCESSING') return 'results'
  return row.stage
}

export function needsReview(row: SchoolRow) {
  return row.autoConclusion === 'REVIEW_REQUIRED' || row.autoConclusion === 'FAIL' ||
    !!row.rulesChanged || !!row.titleNotFound || !!row.titleUnchecked || !!row.formatIssueCount
}

const permissions = {
  PASS: 'CONFIRM_ANONYMIZATION',
  REJECT: 'REJECT_ANONYMIZATION',
  dispatch: 'CONFIRM_DISPATCH',
  terminate: 'TERMINATE',
}

export function canPerform(detail: ThesisDetail | null, action: Command) {
  if (!detail) return false
  if (action === 'check') return detail.stage === 'PREPARING'
  if (action === 'PASS' && !detail.anonymization.report_id) return false
  if (action === 'dispatch' && detail.dispatch_confirmed) return false
  return detail.allowed_actions.includes(permissions[action])
}

export function needsReason(detail: ThesisDetail | null, action?: Command) {
  if (action === 'PASS') {
    return !!detail?.anonymization.findings?.some(
      (f) => f.kind === 'SCHOOL_TERM' && f.severity === 'WARN',
    )
  }
  return action === 'REJECT' || action === 'terminate'
}
