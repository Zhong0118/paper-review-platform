/**
 * @file 认证状态管理（Pinia store）
 */

import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

import { loginWithPassword, logoutSession, refreshSession, type LoginUser } from '@/api/auth'
import { defaultRouteByRole } from '@/router/menus'
import type { RoleCode } from '@/types/roles'

export interface AuthUser {
  id: string
  displayName: string | null
  role: RoleCode
  demo?: boolean
  username?: string | null
  tenantId?: string | null
  tenantCode?: string | null
}

const ACCESS_KEY = 'pr.access_token'
const REFRESH_KEY = 'pr.refresh_token'
const USER_KEY = 'pr.user'

function readUser(): AuthUser | null {
  const raw = sessionStorage.getItem(USER_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as AuthUser
  } catch {
    return null
  }
}

export const useAuthStore = defineStore('auth', () => {
  const accessToken = ref<string | null>(null)
  const refreshToken = ref<string | null>(null)
  const user = ref<AuthUser | null>(null)

  const sessionVersion = ref(0)
  let renewing: Promise<void> | undefined

  function persist() {
    if (accessToken.value) sessionStorage.setItem(ACCESS_KEY, accessToken.value)
    else sessionStorage.removeItem(ACCESS_KEY)
    if (refreshToken.value) sessionStorage.setItem(REFRESH_KEY, refreshToken.value)
    else sessionStorage.removeItem(REFRESH_KEY)
    if (user.value) sessionStorage.setItem(USER_KEY, JSON.stringify(user.value))
    else sessionStorage.removeItem(USER_KEY)
  }

  function setSession(token: string, currentUser: AuthUser, refresh?: string): void {
    sessionVersion.value++
    renewing = undefined
    accessToken.value = token
    user.value = currentUser
    refreshToken.value = refresh ?? null
    persist()
  }

  function clearSession(): void {
    sessionVersion.value++
    renewing = undefined
    accessToken.value = null
    refreshToken.value = null
    user.value = null
    persist()
  }

  function hydrateFromStorage(): void {
    const stored = readUser()
    if (stored?.demo && import.meta.env.VITE_DEMO_MODE !== 'true') {
      clearSession()
      return
    }
    accessToken.value = sessionStorage.getItem(ACCESS_KEY)
    refreshToken.value = sessionStorage.getItem(REFRESH_KEY)
    user.value = stored
  }
  hydrateFromStorage()

  const demoNames: Record<RoleCode, string> = {
    system_admin: '系统管理员',
    school_reviewer: '王老师',
    platform_reviewer: '陈岚',
    student: '林知远',
    supervisor: '赵文博教授',
    expert: '周明远教授',
  }

  function loginAsDemo(role: RoleCode): void {
    setSession(`demo-${role}`, {
      id: `demo-${role}`,
      displayName: demoNames[role],
      role,
      demo: true,
    })
  }

  async function loginWithPasswordAction(username: string, password: string): Promise<void> {
    const result = await loginWithPassword(username, password)
    const apiUser: LoginUser = result.user
    setSession(
      result.access_token,
      {
        id: apiUser.id,
        displayName: apiUser.display_name,
        role: apiUser.role as RoleCode,
        username: apiUser.username,
        tenantId: apiUser.tenant_id,
        tenantCode: apiUser.tenant_code,
      },
      result.refresh_token,
    )
  }

  // Rotating a refresh token is single-use. Share one request within a login only.
  function renewSession() {
    const token = refreshToken.value
    if (!token || user.value?.demo) return
    if (renewing) return renewing
    const version = sessionVersion.value
    renewing = refreshSession(token).then(async result => {
      const current = user.value
      if (sessionVersion.value !== version || !current || current.id !== result.user.id ||
          current.role !== result.user.role || (current.tenantId ?? null) !== result.user.tenant_id) {
        if (version === sessionVersion.value) clearSession()
        await logoutSession(result.refresh_token)
        return
      }
      accessToken.value = result.access_token
      refreshToken.value = result.refresh_token
      persist()
    }).finally(() => {
      if (sessionVersion.value === version) renewing = undefined
    })
    return renewing
  }

  async function logout(): Promise<void> {
    const token = user.value?.demo ? null : refreshToken.value
    clearSession()
    if (token) {
      try {
        await logoutSession(token)
      } catch {
        // This tab is already signed out. The request layer reports network errors.
      }
    }
  }

  const defaultRoute = computed(() => (user.value ? defaultRouteByRole[user.value.role] : '/login'))

  return {
    accessToken,
    refreshToken,
    user,
    defaultRoute,
    sessionVersion,
    renewSession,
    setSession,
    clearSession,
    hydrateFromStorage,
    loginAsDemo,
    loginWithPassword: loginWithPasswordAction,
    logout,
  }
})
