import { httpApi } from './request'
import type { ReviewBatch } from './schoolOperations'

export interface LoginUser {
  id: string
  username: string | null
  display_name: string | null
  role: string
  tenant_id: string | null
  tenant_code: string | null
}

export interface LoginResult {
  access_token: string
  refresh_token: string
  token_type: string
  expires_in: number
  user: LoginUser
}

export function loginWithPassword(username: string, password: string) {
  return httpApi.post<LoginResult>('/auth/login', { username, password })
}

export function refreshSession(refreshToken: string) {
  return httpApi.post<LoginResult>('/auth/refresh', { refresh_token: refreshToken })
}

export function logoutSession(refreshToken: string) {
  return httpApi.post('/auth/logout', { refresh_token: refreshToken })
}

export function fetchMe() {
  return httpApi.get<LoginUser>('/me')
}

export interface Eligibility {
  eligible: boolean
  status: 'ELIGIBLE' | 'SUSPENDED' | 'UNASSIGNED'
  student_no: string
  student_name: string
  supervisor_name: string | null
  degree_type: string | null
  tenant_name: string
  college_name: string
  batch_id: string | null
  batch_code?: string | null
  active_thesis_id: string | null
  batch_status: ReviewBatch['status'] | null
  batch_name: string
  deadline: string
}

export function fetchEligibility() {
  return httpApi.get<Eligibility>('/me/eligibility')
}
