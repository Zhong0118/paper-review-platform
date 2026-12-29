import { createPinia, setActivePinia } from 'pinia'
import { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAuthStore } from '@/stores/auth'
import http, { httpApi } from '../request'
import { loginWithPassword } from '../auth'
import { getFileContent, uploadFileContent } from '../files'

const initialAdapter = http.defaults.adapter
const identity = { id: 'expert', displayName: '评阅人', role: 'expert' } as const
const rotated = {
  access_token: 'new-access', refresh_token: 'rotated',
  user: { id: 'expert', role: 'expert', tenant_id: null },
}
const replace = vi.fn()
function response(config: InternalAxiosRequestConfig, data: unknown) {
  return { config, data: { data }, status: 200, headers: {}, statusText: 'OK' }
}
function deny(config: InternalAxiosRequestConfig) {
  throw new AxiosError('401', 'ERR_BAD_REQUEST', config, undefined, {
    ...response(config, null), status: 401, data: { code: 'AUTH_REQUIRED', message: '用户名或密码错误' },
  })
}
beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  setActivePinia(createPinia())
  useAuthStore().setSession('old-access', identity, 'original')
  vi.stubGlobal('location', { replace, pathname: '/expert/review', search: '?task_id=17', hash: '' })
})
afterEach(() => {
  http.defaults.adapter = initialAdapter
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('discards a stored demo identity when the same tab loads the real application', () => {
  vi.stubEnv('VITE_DEMO_MODE', 'true')
  useAuthStore().loginAsDemo('expert')
  expect(useAuthStore(createPinia()).user?.demo).toBe(true)
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  const live = useAuthStore(createPinia())
  expect(live.user).toBeNull()
  expect(live.accessToken).toBeNull()
  expect(sessionStorage.getItem('pr.user')).toBeNull()
  expect(sessionStorage.getItem('pr.access_token')).toBeNull()
  live.setSession('access', identity, 'refresh')
  expect(useAuthStore(createPinia()).user).toMatchObject(identity)
})

it('does not keep a session alive for an unattended reader, but can renew on return', async () => {
  const calls: string[] = []
  http.defaults.adapter = async config => {
    calls.push(config.url!)
    if (config.url === '/auth/refresh') return response(config, rotated)
    if (config.headers.Authorization !== 'Bearer new-access') deny(config)
    return response(config, 'ok')
  }
  const url = '/expert/tasks/17/materials'
  await expect(httpApi.get(url, { readingCheck: 'timer' })).rejects.toMatchObject({ response: { status: 401 } })
  expect(calls).toEqual([url])
  expect(replace).not.toHaveBeenCalled()
  await expect(httpApi.get(url, { readingCheck: 'resume' })).resolves.toBe('ok')
  expect(calls).toEqual([url, url, '/auth/refresh', url])
})

it('rotates once for simultaneous expiry, keeping the draft body and command key', async () => {
  const seen: InternalAxiosRequestConfig[] = []
  http.defaults.adapter = async config => {
    seen.push(config)
    if (config.url === '/auth/refresh') return response(config, rotated)
    if (config.headers.Authorization !== 'Bearer new-access') deny(config)
    return response(config, 'saved')
  }
  const write = () => httpApi.put('/draft', { expected_revision: 2 }, { idempotencyKey: 'key' })
  expect(await Promise.all([write(), write()])).toEqual(['saved', 'saved'])
  expect(seen.filter(c => c.url === '/auth/refresh')).toHaveLength(1)
  expect(seen[4]?.headers.get('Idempotency-Key')).toBe('key')
  expect(seen[4]?.data).toBe('{"expected_revision":2}')
  expect(sessionStorage.getItem('pr.refresh_token')).toBe('rotated')
})

it('returns failed logins to the form without attempting a refresh', async () => {
  const send = vi.fn(async (config: InternalAxiosRequestConfig) => deny(config))
  http.defaults.adapter = send
  await expect(loginWithPassword('wrong', 'bad')).rejects.toThrow('用户名或密码错误')
  expect(send).toHaveBeenCalledTimes(1)
  expect(replace).not.toHaveBeenCalled()
})

it('does not replay a previous account’s pending write after another sign-in', async () => {
  const auth = useAuthStore()
  const send = vi.fn(async (config: InternalAxiosRequestConfig) => {
    auth.setSession('second', { ...identity, id: 'another' }, 'second-refresh')
    return deny(config)
  })
  http.defaults.adapter = send
  await expect(httpApi.post('/draft')).rejects.toThrow()
  expect(send).toHaveBeenCalledTimes(1)
  expect(auth.accessToken).toBe('second')
  expect(replace).not.toHaveBeenCalled()
})

it('does not lose the current session on a temporary refresh failure', async () => {
  http.defaults.adapter = async config => {
    if (config.url === '/auth/refresh') throw new Error('暂时离线')
    return deny(config)
  }
  await expect(httpApi.get('/me')).rejects.toThrow('暂时离线')
  expect(useAuthStore().refreshToken).toBe('original')
  expect(replace).not.toHaveBeenCalled()
})

it('ends a revoked session without looping and preserves the task destination', async () => {
  const send = vi.fn(async (config: InternalAxiosRequestConfig) => deny(config))
  http.defaults.adapter = send
  await expect(httpApi.get('/me')).rejects.toThrow()
  expect(send).toHaveBeenCalledTimes(2)
  expect(useAuthStore().user).toBeNull()
  expect(replace).toHaveBeenCalledWith('/login?redirect=%2Fexpert%2Freview%3Ftask_id%3D17')
})

it('uses the current access token for a prepared upload', async () => {
  const send = vi.fn(async (config: InternalAxiosRequestConfig) => response(config, {}))
  http.defaults.adapter = send
  await uploadFileContent('/api/v1/files/abc/content', new Blob(['pdf']))
  expect(send.mock.calls[0]?.[0].headers.Authorization).toBe('Bearer old-access')
  expect(send.mock.calls[0]?.[0].url).toBe('/files/abc/content')
})

it('revokes a rotated token arriving after sign-out without restoring the old account', async () => {
  const auth = useAuthStore()
  const revoked: string[] = []
  http.defaults.adapter = async config => {
    if (config.url === '/auth/refresh') {
      await auth.logout()
      return response(config, rotated)
    }
    if (config.url === '/auth/logout') {
      revoked.push(JSON.parse(config.data).refresh_token)
      return response(config, {})
    }
    return deny(config)
  }
  await expect(httpApi.get('/me')).rejects.toThrow()
  expect(revoked).toEqual(['original', 'rotated'])
  expect(auth.user).toBeNull()
  expect(sessionStorage.getItem('pr.refresh_token')).toBeNull()
  expect(replace).not.toHaveBeenCalled()
})

it('stops after a single retry if the new access token is also rejected', async () => {
  const send = vi.fn(async (config: InternalAxiosRequestConfig) =>
    config.url === '/auth/refresh' ? response(config, rotated) : deny(config))
  http.defaults.adapter = send
  await expect(httpApi.get('/me')).rejects.toThrow()
  expect(send).toHaveBeenCalledTimes(3)
  expect(useAuthStore().user).toBeNull()
  expect(replace).toHaveBeenCalledTimes(1)
})

it('does not send upload credentials outside the file endpoint', async () => {
  const send = vi.fn(async (config: InternalAxiosRequestConfig) => response(config, {}))
  http.defaults.adapter = send
  await expect(uploadFileContent('https://example.org/files/abc/content', new Blob())).rejects.toThrow('上传地址无效')
  expect(send).not.toHaveBeenCalled()
})

it('keeps objection conflicts available to the form without a duplicate global warning', async () => {
  const { ElMessage } = await import('element-plus')
  const { createObjection } = await import('../objections')
  const message = vi.spyOn(ElMessage, 'error')
  http.defaults.adapter = async config => {
    throw new AxiosError('409', 'ERR_BAD_REQUEST', config, undefined, {
      ...response(config, null), status: 409, data: { code: 'VERSION_CONFLICT' },
    })
  }
  try {
    await expect(createObjection('a', { reason: '复核', expected_publication_no: 1 })).rejects.toMatchObject({ response: { status: 409 } })
    expect(message).not.toHaveBeenCalled()
    await expect(httpApi.post('/other')).rejects.toThrow()
    expect(message).toHaveBeenCalledOnce()
  } finally {
    message.mockRestore()
  }
})

it('cancels a discarded manuscript request without reporting a server failure', async () => {
  const { ElMessage } = await import('element-plus')
  const message = vi.spyOn(ElMessage, 'error')
  const controller = new AbortController()
  const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => response(config, null))
  http.defaults.adapter = adapter
  try {
    const pending = getFileContent('previous', controller.signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'ERR_CANCELED' })
    expect(adapter).not.toHaveBeenCalled()
    expect(message).not.toHaveBeenCalled()
  } finally {
    message.mockRestore()
  }
})
