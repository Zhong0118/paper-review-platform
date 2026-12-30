import { onBeforeUnmount, ref, shallowRef } from 'vue'
import type { StatisticsPeriod } from '@/api/dashboard'
import { useAuthStore } from '@/stores/auth'

export function useStatisticsQuery<T>(
  role: 'school_reviewer' | 'platform_reviewer',
  query: (period?: StatisticsPeriod, signal?: AbortSignal) => Promise<T>,
) {
  const auth = useAuthStore()
  const data = shallowRef<T>()
  const pending = ref(false)
  const failed = ref(false)
  let current: AbortController | undefined

  async function load(period?: StatisticsPeriod | null) {
    current?.abort()
    data.value = undefined
    failed.value = false
    pending.value = period !== null && auth.user?.role === role
    if (period === null || !pending.value) return
    current = new AbortController()
    const { signal } = current
    try {
      const result = await query(period, signal)
      if (!signal.aborted) data.value = result
    } catch {
      if (!signal.aborted) failed.value = true
    } finally {
      if (!signal.aborted) pending.value = false
    }
  }
  onBeforeUnmount(() => current?.abort())
  return { data, pending, failed, load }
}
