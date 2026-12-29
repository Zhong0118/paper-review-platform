import type { AuthUser } from '@/stores/auth'
import type { Router } from 'vue-router'

// Only offer Back when this tab actually came from the corresponding school list.
export function schoolBackLabel(router: Router) {
  const back = router?.options?.history.state.back
  if (typeof back !== 'string' || !back.startsWith('/school/')) return ''
  const { path, query } = router.resolve(back)
  if (path === '/school/progress') return '返回评审进度'
  if (path === '/school/batch-rules' && typeof query.closeout === 'string' && query.closeout) return '返回批次收尾'
  return ''
}

// Search can include a student name. Restore only on Back in the same session.
export const progressFilters = new WeakMap<AuthUser, {
  detail: string
  search: string
  batch: string
  follow: string
}>()
