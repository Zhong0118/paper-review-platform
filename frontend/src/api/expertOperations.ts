import http, { httpApi, type RequestOptions } from './request'

export interface ExpertConflict {
  kind: 'TENANT_ID' | 'SUPERVISOR_NAME'
  value: string
}

export interface SecondaryDiscipline {
  discipline_code: string
  name: string
}

export interface ExpertRecord {
  id: string
  user_id: string
  username: string
  display_name: string
  account_status: string
  unit: string
  title: string
  discipline_codes: string[]
  secondary_disciplines: SecondaryDiscipline[]
  profile_alerts: string[]
  province_name: string | null
  doctoral_supervisor: boolean | null
  masters_supervisor: boolean | null
  research_directions: string[]
  keywords: string[]
  source_url: string | null
  source_note: string | null
  source_checked_at: string | null
  qualification_status: 'PENDING' | 'APPROVED' | 'REJECTED'
  service_status: 'AVAILABLE' | 'UNAVAILABLE'
  conflicts: ExpertConflict[]
  version: number
  pending_change?: PendingChange
}

export type MatchingFields = Pick<ExpertRecord, 'discipline_codes' | 'secondary_disciplines' | 'research_directions' | 'keywords'>
interface PendingChange {
  id: string
  base_version: number
  proposed: MatchingFields
  created_at: string
}
type Decision = { version: number; status: 'APPROVED' | 'REJECTED'; reason: string }
export interface MyExpertProfile extends Pick<ExpertRecord, 'version' | 'unit' | 'title' | 'qualification_status' | 'service_status'> {
  current: MatchingFields
  disciplines: ExpertOptions['disciplines']
  latest_change: (PendingChange & { status: 'PENDING' | Decision['status']; reason: string | null }) | null
}
export const myExpertProfile = () => httpApi.get<MyExpertProfile>('/expert/profile')
export const proposeProfileChange = (body: MatchingFields & {version: number}, key: string) =>
  httpApi.post('/expert/profile/changes', body, {idempotencyKey: key, handlesConflict: true})
export const reviewProfileChange = (id: string, body: Decision, key: string) =>
  httpApi.post(`/platform-review/expert-profile-changes/${id}:review`, body, {idempotencyKey: key, handlesConflict: true})

export interface ExpertOptions {
  provinces: string[]
  titles: string[]
  schools: { id: string; name: string; code: string; status: string }[]
  disciplines: { code: string; name: string }[]
}

export interface CreateExpert {
  username: string
  display_name: string
  initial_password: string
  unit: string
  title: string
  discipline_codes: string[]
  secondary_disciplines: SecondaryDiscipline[]
}

export const listExperts = (params: Record<string, string> = {}) => httpApi.get<ExpertRecord[]>('/platform-review/experts', { params })
export const expertOptions = () => httpApi.get<ExpertOptions>('/platform-review/expert-options')
export const createExpert = (body: CreateExpert, options: RequestOptions) => httpApi.post<ExpertRecord>('/platform-review/experts', body, { ...options, handlesConflict: true })
export const updateExpert = (id: string, body: ExpertProfile & { version: number; confirm_profile?: boolean }) => httpApi.patch<ExpertRecord>(`/platform-review/experts/${id}`, body, { handlesConflict: true })
export const reviewQualification = (id: string, body: { version: number; status: 'APPROVED' | 'REJECTED'; reason: string }) => httpApi.post<ExpertRecord>(`/platform-review/experts/${id}:review-qualification`, body, { handlesConflict: true })
export const setServiceStatus = (id: string, body: { version: number; status: 'AVAILABLE' | 'UNAVAILABLE'; reason: string }) => httpApi.post<ExpertRecord>(`/platform-review/experts/${id}:set-service-status`, body, { handlesConflict: true })
export const replaceConflicts = (id: string, body: { version: number; items: ExpertConflict[] }) => httpApi.put<ExpertRecord>(`/platform-review/experts/${id}/conflicts`, body, { handlesConflict: true })

export type ExpertProfile = Pick<ExpertRecord, 'unit' | 'title' | 'discipline_codes' | 'secondary_disciplines' | 'province_name' | 'doctoral_supervisor' | 'masters_supervisor' | 'research_directions' | 'keywords' | 'source_url' | 'source_note'>
export interface ExpertImportPreview {
  preview_id: string
  expires_at: string
  changes: { expert_id: string; username: string; version: number; diff: Record<string, { before: unknown; after: unknown }> }[]
  errors: { row: number; message: string }[]
}
export const previewExpertImport = (file: File) => {
  const body = new FormData(); body.append('file', file)
  return httpApi.post<ExpertImportPreview>('/platform-review/experts/import:preview', body)
}
export const applyExpertImport = (preview_id: string, key: string) => httpApi.post<{ preview_id: string; updated_count: number }>('/platform-review/experts/import:apply', { preview_id }, { idempotencyKey: key })
export const downloadExpertTemplate = async () => (await http.get<Blob>('/platform-review/experts/import-template', { responseType: 'blob' })).data
