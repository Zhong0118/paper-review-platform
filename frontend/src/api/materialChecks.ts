import http, { httpApi } from './request'

export interface CheckRecord {
  id: string
  created_at: string
  version_no: number
  title: string
  current: boolean
  origin: 'STUDENT' | 'SCHOOL' | 'SUBMISSION' | null
  auto_conclusion: string
  title_status: 'FOUND' | 'TITLE_NOT_FOUND' | 'NOT_CHECKED' | null
  terms_version: number | null
  page_count: number | null
  format_issue_count: number | null
}

export function listChecks(id: string, offset: number, limit: number, signal: AbortSignal) {
  return httpApi.get<{total: number; items: CheckRecord[]}>(`/theses/${id}/sensitive-checks`, {
    params: { offset, limit }, signal, handlesAccessDenied: true,
  })
}

export async function downloadCheck(id: string, reportId: string, signal: AbortSignal) {
  const { data } = await http.get<Blob>(`/theses/${id}/sensitive-checks/${reportId}/report.pdf`, {
    responseType: 'blob', signal,
  })
  if (signal.aborted) return
  if (!data.size || data.type !== 'application/pdf') throw new Error('未收到检测报告')
  const url = URL.createObjectURL(data)
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = `材料检测报告-${reportId.slice(0, 8)}.pdf`
    link.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}
