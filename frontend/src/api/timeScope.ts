import type { RequestOptions } from './request'
export type TimeScope = 'all' | 'past_year'
export interface TimeScopeMeta { scope: TimeScope; from: string; asOf: string; earlierPending?: number }
export type TimeScopeReporter = (meta: TimeScopeMeta) => void
export function scopeOptions(scope: TimeScope, report?: TimeScopeReporter): RequestOptions {
  return { params: { time_scope: scope }, onHeaders: headers => {
    const value = headers['x-time-scope'], from = headers['x-time-from'], asOf = headers['x-as-of']
    if ((value === 'all' || value === 'past_year') && typeof from === 'string' && typeof asOf === 'string') {
      const count = headers['x-earlier-pending']
      const meta: TimeScopeMeta = { scope: value, from, asOf }
      if (value === 'past_year' && typeof count === 'string' && /^\d+$/.test(count)) meta.earlierPending = Number(count)
      report?.(meta)
    }
  } }
}
