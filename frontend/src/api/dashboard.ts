import { httpApi } from './request'
import type { TimeScope } from './timeScope'
export type StatusFilter = 'ALL' | 'WAITING' | 'INVITED' | 'IN_REVIEW' | 'SUBMITTED'
export interface Dashboard {
  as_of: string
  time_scope: TimeScope
  time_from: string | null
  cards: { waiting_theses: number; invited_tasks: number; in_review_tasks: number; submitted_tasks: number; overdue_tasks: number|null }
  overdue_status: 'NOT_CONFIGURED'|'CONFIGURED'
  published_count?: number
  published_score_bands?: Array<{ code: string; count: number }>
}
export const schoolDashboard = (scope: TimeScope) => httpApi.get<Dashboard>('/school-review/dashboard', { params: { time_scope: scope } })
export const platformDashboard = (scope: TimeScope) => httpApi.get<Dashboard>('/platform-review/dashboard', { params: { time_scope: scope } })

export interface ReviewCounts {
  sent: number
  waiting: number
  invited: number
  in_review: number
  submitted: number
  published: number
  passed: number
  revision_required: number
  failed: number
}

export interface ReviewBreakdown extends ReviewCounts {
  batch_id: string
  batch_code: string
  batch_name: string
  college_id: string | null
  college_name: string | null
  discipline_code: string | null
  discipline_name: string | null
}

export interface StatisticsPeriod {
  start_date: string
  end_date: string
}

interface StatisticsSnapshot {
  as_of: string
  start_date: string | null
  end_date: string | null
}

export interface BatchScores {
  batch_id: string
  scored: number
  score_sum: number
  bands: Array<{ min: number; max: number; count: number }>
  complete: number
  dimensions: Array<{ key: string; label: string; max_score: number; score_sum: number }>
}

export interface ReviewStatistics extends StatisticsSnapshot {
  rows: ReviewBreakdown[]
  analysis: BatchScores[]
}

export function schoolReviewStatistics(params?: StatisticsPeriod, signal?: AbortSignal) {
  return httpApi.get<ReviewStatistics>('/school-review/statistics', { params, signal })
}

type ExpertGroup = { label: string; count: number }

export interface ExpertStatistics extends StatisticsSnapshot {
  experts: number
  tasks: number
  minimum: number
  suppressed: boolean
  titles: ExpertGroup[]
  supervisors: ExpertGroup[]
  institutions: ExpertGroup[]
}

export function platformExpertStatistics(params?: StatisticsPeriod, signal?: AbortSignal) {
  return httpApi.get<ExpertStatistics>('/platform-review/expert-statistics', { params, signal })
}

export interface GeographyUnit {
  name: string
  count: number
  point?: { longitude: number; latitude: number }
}

export interface GeographyRegion {
  province: string
  count: number
  unit_count: number
  units: GeographyUnit[]
}

interface GeographyDistribution {
  total: number
  unmatched: number
  withheld: number
  regions: GeographyRegion[]
}

export interface Geography extends StatisticsSnapshot {
  minimum: number
  sending: GeographyDistribution
  receiving: GeographyDistribution
}

export function platformGeography(params?: StatisticsPeriod, signal?: AbortSignal) {
  return httpApi.get<Geography>('/platform-review/geography', { params, signal })
}
