import http, { httpApi } from './request'
import type { FormatRules } from './sensitiveChecks'

export interface FormatItem {
  filename: string
  title: string
  english_title: string
  student_no: string
  error?: string
  page_count: number | null
  issues: { message: string; pages?: number[] }[]
}

export interface RunSummary {
  id: string
  created_at: string
  batch: boolean
  title: string
  code: string
  total: number
  failed: number
  flagged: number
}

export interface FormatRun extends RunSummary { items: FormatItem[]; rules: FormatRules }
export interface RuleInfo { code: string; version: number; rules: FormatRules }

const url = '/format-checks'
export const rules = (signal: AbortSignal) => httpApi.get<RuleInfo>(url + '/rules', { signal })
export const history = (offset: number, signal: AbortSignal) =>
  httpApi.get<{ total: number; items: RunSummary[] }>(url, { params: { offset }, signal })
export const run = (id: string, signal: AbortSignal) => httpApi.get<FormatRun>(url + '/' + id, { signal })
export const submit = (body: FormData, key: string, signal: AbortSignal) =>
  httpApi.post<FormatRun>(url, body, { idempotencyKey: key, signal, timeout: 120000, handlesConflict: true })

export function save(data: Blob, name: string) {
  const href = URL.createObjectURL(data)
  const link = document.createElement('a')
  link.href = href
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}

export async function download(id: string, index: number, signal: AbortSignal, original?: File) {
  const path = url + '/' + id + '/' + index
  const options = { responseType: 'blob' as const, signal, timeout: 60000 }
  const form = new FormData()
  if (original) form.append('file', original)
  const { data } = original
    ? await http.post<Blob>(path + '/annotated.docx', form, options)
    : await http.get<Blob>(path + '/report.pdf', options)
  if (signal.aborted) return
  const mime = original ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/pdf'
  if (data.type !== mime || !data.size) throw new Error('报告内容异常')
  save(data, '格式检测-' + id.slice(0, 8) + '-' + (index + 1) + (original ? '.docx' : '.pdf'))
}
