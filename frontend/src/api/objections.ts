import { httpApi, type RequestOptions } from './request'
import type { PublicationInfo, PublishedItem, ReviewOutcome } from './results'
import type { ReviewRule } from './review'

export interface ObjectionRow {
  id: string
  thesis_id: string
  publication_no?: number | null
  current_publication_no?: number | null
  reason: string
  request: string
  created_at: string
  status: string
  channel: string | null
  conclusion: string | null
  student_name?: string
  thesis_title?: string
}

export function createObjection(thesisId: string, body: { reason: string; request?: string; expected_publication_no: number }, options?: RequestOptions) {
  return httpApi.post<ObjectionRow>(`/my/theses/${thesisId}/objections`, body, { ...options, handlesConflict: true })
}

export function listMyObjections(thesisId: string) {
  return httpApi.get<ObjectionRow[]>(`/my/theses/${thesisId}/objections`)
}

export function listSchoolObjections() {
  return httpApi.get<ObjectionRow[]>('/school-review/objections')
}

export interface ObjectionSnapshot extends PublicationInfo {
  objection_id: string
  thesis_id: string
  total: number
  items: PublishedItem[]
  rule_snapshot: ReviewRule
  outcome: ReviewOutcome
}

export function getObjectionPublication(id: string, signal: AbortSignal) {
  return httpApi.get<ObjectionSnapshot>(`/school-review/objections/${id}/publication`, { signal })
}

export function startObjection(id: string) {
  return httpApi.post<ObjectionRow>(`/school-review/objections/${id}:start`)
}

export function resolveObjection(id: string, body: { channel: 'ONLINE' | 'OFFLINE'; conclusion: string }) {
  return httpApi.post<ObjectionRow>(`/school-review/objections/${id}:record-resolution`, body)
}
