import { ref, watch } from 'vue'
import { apiStatus, isAccessDenied } from '@/api/errors'
import { useAuthStore } from '@/stores/auth'

// 初次授权由正文请求完成。复核只读当前材料的元数据，切稿后废弃旧响应。
export function useReadingAccess<T>(
  current: () => T | null,
  verify: (item: T, signal: AbortSignal, reason: 'timer' | 'resume') => Promise<boolean>,
  close: () => void,
) {
  const auth = useAuthStore()
  const paused = ref(false)
  const concealed = ref(false)
  let retry: (() => void) | undefined
  watch(() => auth.sessionVersion, () => { if (current()) close() })
  watch(current, (item, _, cleanup) => {
    paused.value = false
    concealed.value = false
    if (item === null) return
    let pending: AbortController | undefined
    const check = async (reason: 'timer' | 'resume') => {
      if (document.visibilityState !== 'visible') {
        // 返回时先核对再显示，不能采信切到后台前发出的请求。
        concealed.value = true
        pending?.abort()
        pending = undefined
        return
      }
      if (pending) return
      pending = new AbortController()
      const { signal } = pending
      try {
        const allowed = await verify(item, signal, reason)
        if (signal.aborted) return
        if (allowed) paused.value = false
        else close()
      } catch (error) {
        if (signal.aborted) return
        // 短期令牌到期后，由用户返回或重试触发正常续期。网络异常保留本地输入。
        const expired = reason === 'timer' && apiStatus(error) === 401
        if (!expired && isAccessDenied(error)) close()
        else paused.value = true
      } finally {
        if (!signal.aborted) {
          pending = undefined
          concealed.value = false
        }
      }
    }
    const resume = () => void check('resume')
    retry = resume
    const timer = window.setInterval(() => void check('timer'), 30_000)
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('focus', resume)
    window.addEventListener('pageshow', resume)
    cleanup(() => {
      pending?.abort()
      retry = undefined
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('focus', resume)
      window.removeEventListener('pageshow', resume)
    })
  }, { immediate: true })
  return { paused, concealed, retry: () => retry?.() }
}
