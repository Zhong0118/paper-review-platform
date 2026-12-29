import { scopeOptions, type TimeScope, type TimeScopeReporter } from './timeScope'
import { httpApi, type RequestOptions } from './request'
import type { ThesisDetail } from './theses'

export interface PreparationItem {
  version_no: number | null
  checked_version_no: number | null
  title_not_found?: boolean
  title_unchecked?: boolean
  rules_changed?: boolean
  format_issue_count?: number
  id: string
  stage: string
  updated_at: string
  dispatch_confirmed: boolean
  review_batch: { id: string; name: string }
  student: { name: string; student_no: string } | null
  anonymization: { auto_conclusion: string | null }
  current_version: {
    id: string
    title: string
    discipline_code: string
    discipline_name: string
    school_program: { code: string; name: string } | null
  } | null
}

export function listSchoolTheses(scope?: TimeScope, report?: TimeScopeReporter) {
  return httpApi.get<PreparationItem[]>('/school-review/preparation-queue',
    scope === undefined ? undefined : scopeOptions(scope, report))
}

export function getSchoolThesis(id: string, options?: RequestOptions) {
  return httpApi.get<ThesisDetail>(`/school-review/theses/${id}`, options)
}

export function confirmAnonymization(
  id: string,
  body: { version: number; reason?: string } & (
    { decision: 'PASS'; expected_report_id: string } | { decision: 'REJECT'; expected_report_id?: string }
  ),
  options?: RequestOptions,
) {
  return httpApi.post<ThesisDetail>(`/school-review/theses/${id}:confirm-anonymization`, body, options)
}

export function terminateThesis(
  id: string, body: { version: number; reason: string; expected_content_revision?: string }, options?: RequestOptions,
) {
  return httpApi.post<ThesisDetail>(`/school-review/theses/${id}:terminate`, body, options)
}
