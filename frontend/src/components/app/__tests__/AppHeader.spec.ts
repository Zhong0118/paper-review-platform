import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { describe, expect, it } from 'vitest'

import { useAuthStore } from '@/stores/auth'
import AppHeader from '../AppHeader.vue'

describe('AppHeader demo role switch', () => {
  it('returns to role selection through SPA navigation for demo sessions', async () => {
    const pinia = createPinia(); setActivePinia(pinia)
    useAuthStore().loginAsDemo('school_reviewer')
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/school/results', component: { template: '<div />' } },
      { path: '/login', component: { template: '<div />' } },
    ] })
    await router.push('/school/results'); await router.isReady()
    const wrapper = mount(AppHeader, { props: { demoMode: true }, global: { plugins: [pinia, router] } })

    await wrapper.get('[data-action="switch-demo-role"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/login')
  })
})

it('honors editor navigation guards before logging out and removes the session on exit', async () => {
  const pinia = createPinia()
  const auth = useAuthStore(pinia)
  auth.setSession('access', { id: 'expert', role: 'expert', displayName: '测试专家' })
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/expert/review', component: { template: '<div />' } },
    { path: '/login', component: { template: '<div />' } },
  ] })
  await router.push('/expert/review')
  const unblock = router.beforeEach(() => false)
  const wrapper = mount(AppHeader, { props: { demoMode: false }, global: { plugins: [pinia, router] } })
  const button = wrapper.get('[data-action="logout"]')
  await button.trigger('click')
  await flushPromises()
  expect(auth.accessToken).toBe('access')
  unblock()
  await button.trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.path).toBe('/login')
  expect(sessionStorage.getItem('pr.user')).toBeNull()
})
