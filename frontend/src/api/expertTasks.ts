import type { ExtensionRecord, TaskDeadline } from './taskTiming'
import { scopeOptions, type TimeScope, type TimeScopeReporter } from './timeScope'
import { httpApi, type RequestOptions } from './request'

export type ReviewTaskStatus =
  | 'INVITED'
  | 'IN_REVIEW'
  | 'SUBMITTED'
  | 'REJECTED'
  | 'ACCEPT_TIMEOUT'
  | 'CANCELLED'

export type ExpertTaskAction = 'ACCEPT_TASK' | 'REJECT_TASK' | 'CONTINUE_REVIEW' | 'VIEW_SUBMITTED'

export interface ExpertTaskRow {
  review_days?: number
  correction_required?: boolean
  extension_status?: ExtensionRecord['status'] | null
  deadline?: TaskDeadline
  id: string
  status: ReviewTaskStatus
  anonymous_id?: string
  anonymous_title?: string
  discipline_code?: string
  discipline_name?: string
  allowed_actions?: ExpertTaskAction[]
}

export interface ExpertInvitation extends ExpertTaskRow {
  discipline_code: string
  discipline_name: string
  anonymous_id: string
  anonymous_title?: string
  fee: string
}

export function listExpertTasks(scope?: TimeScope, report?: TimeScopeReporter) {
  return scope === undefined ? httpApi.get<ExpertTaskRow[]>('/expert/tasks') : httpApi.get<ExpertTaskRow[]>('/expert/tasks', scopeOptions(scope, report))
}

export function getInvitation(taskId: string) {
  return httpApi.get<ExpertInvitation>(`/expert/tasks/${taskId}/invitation`)
}

const invitationOptions = { handlesConflict: true, handlesAccessDenied: true }

export function acceptTask(taskId: string) {
  return httpApi.post(`/expert/tasks/${taskId}:accept`, undefined, invitationOptions)
}

export function rejectTask(taskId: string, reason: string) {
  return httpApi.post(`/expert/tasks/${taskId}:reject`, { reason }, invitationOptions)
}

export interface ExpertMaterials {
  task_id: string
  files: Array<{ file_id: string; purpose: string; filename: string }>
}

export function getMaterials(taskId: string, signal?: AbortSignal, readingCheck?: RequestOptions['readingCheck']) {
  return httpApi.get<ExpertMaterials>(`/expert/tasks/${taskId}/materials`, { signal, readingCheck, handlesAccessDenied: true })
}
