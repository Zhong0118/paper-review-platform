import { createPinia, setActivePinia } from 'pinia'
import { mount, flushPromises } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import LoginPage from '../pages/LoginPage.vue'
import { useAuthStore } from '@/stores/auth'

vi.mock('@/api/auth', () => ({
  loginWithPassword: vi.fn(async () => ({
    access_token: 'access-token',
    refresh_token: 'refresh-token',
    token_type: 'bearer',
    expires_in: 1800,
    user: {
      id: 'u1',
      username: 'student.lin',
      display_name: '林知远',
      role: 'student',
      tenant_id: 't1',
      tenant_code: 'demo-univ',
    },
  })),
  logoutSession: vi.fn(),
  fetchMe: vi.fn(),
}))

describe('real login', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    sessionStorage.clear()
  })

  it('explains who can help each role without requesting credentials or signing in', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: LoginPage }] })
    const pinia = createPinia()
    const login = vi.spyOn(useAuthStore(pinia), 'loginWithPassword')
    const wrapper = mount(LoginPage, { props: { demoMode: false }, global: { plugins: [pinia, router] } })
    const help = wrapper.get('details')
    expect(help.attributes('open')).toBeUndefined()
    await help.get('summary').trigger('click')
    expect(help.attributes('open')).toBeDefined()
    expect(help.text()).toContain('学生、导师联系本校审核员')
    expect(help.text()).toContain('学校审核员联系系统管理员')
    expect(help.text()).toContain('专家联系平台运营人员')
    expect(help.text()).toContain('平台运营人员和系统管理员联系运维负责人')
    expect(help.text()).toContain('不要发送密码')
    expect(help.find('input, form').exists()).toBe(false)
    expect(login).not.toHaveBeenCalled()
  })

  it.each([
    ['', '/student/dashboard'],
    ['/student/results?thesisId=a', '/student/results?thesisId=a'],
    ['/school/results', '/student/dashboard'],
    ['/notifications', '/student/dashboard'],
    ['//example.invalid', '/student/dashboard'],
  ])('logs in and returns only to authorized live destinations (%s)', async (redirect, expected) => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/student/results', component: { template: '<div />' }, meta: { roleCodes: ['student'], layout: 'portal', pageId: 'PAGE-012' } },
        { path: '/school/results', component: { template: '<div />' }, meta: { roleCodes: ['school_reviewer'], layout: 'portal', pageId: 'PAGE-011' } },
        { path: '/notifications', component: { template: '<div />' }, meta: { roleCodes: ['student'], demoOnly: true, layout: 'portal', pageId: 'PAGE-015' } },
        { path: '/student/dashboard', component: { template: '<div>dashboard</div>' } },
      ],
    })
    await router.push({ path: '/', query: { redirect } })
    await router.isReady()
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mount(LoginPage, {
      props: { demoMode: false },
      global: { plugins: [pinia, router] },
    })

    await wrapper.get('input[autocomplete="username"]').setValue('student.lin')
    await wrapper.get('input[autocomplete="current-password"]').setValue('ChangeMe!dev-only')
    await wrapper.get('#login-panel-platform').trigger('submit')
    await flushPromises()

    expect(useAuthStore().user?.role).toBe('student')
    expect(sessionStorage.getItem('pr.access_token')).toBe('access-token')
    expect(router.currentRoute.value.fullPath).toBe(expected)
  })
})
