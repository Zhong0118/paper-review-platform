import { httpApi } from './request'

export interface SensitiveFinding {
  field: string
  location: string
  matched_text: string
  kind?: 'IDENTITY' | 'SCHOOL_TERM' | 'TITLE_NOT_FOUND'
  source?: string
  page_number?: number | null
  context?: string
  severity?: 'WARN' | 'BLOCK'
  description?: string
}
export interface FormatRules {
  min_pages: number | null
  max_pages: number | null
  require_a4: boolean
  required_texts: string[]
}
export interface FormatIssue {
  kind: 'PAGE_COUNT' | 'PAPER_SIZE' | 'REQUIRED_TEXT'
  message: string
  pages: number[]
  uncertain: boolean
}
export interface SensitiveReport {
  report_id?: string
  auto_conclusion: string | null
  manual_conclusion: string | null
  findings: SensitiveFinding[]
  stale?: boolean
  source_metadata?: {
    thesis_version_id: string; file_id: string; file_sha256: string; detector_version: string; terms_version: number
    input_sha256?: string; title_status: 'FOUND' | 'TITLE_NOT_FOUND' | 'NOT_CHECKED'
    uncertain: boolean; uncertain_pages: number[]; page_count: number
    format_check?: { rules: FormatRules; issues: FormatIssue[] }
  } | null
}
export interface SensitiveTerm { text: string; severity: 'WARN' | 'BLOCK'; description: string }
export interface SensitiveTerms { version: number; terms: SensitiveTerm[]; format_rules?: FormatRules; format_code?: string }
export const getSensitiveTerms = () => httpApi.get<SensitiveTerms>('/school-admin/sensitive-terms')
export const saveSensitiveTerms = (body: {expected_version: number; terms: SensitiveTerm[]; format_rules?: FormatRules}) =>
  httpApi.put<SensitiveTerms>('/school-admin/sensitive-terms', body)
export const checkSensitiveThesis = (id: string, body: {expected_version: number; file_id: string}, school = false) =>
  httpApi.post<SensitiveReport>(`${school ? '/school-review' : ''}/theses/${id}/sensitive-checks`, body, { handlesConflict: school })
