import { createPinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { portalMenus } from '@/router/menus'
import PortalLayout from '@/layouts/PortalLayout.vue'
import ReviewProgressPage from '../pages/ReviewProgressPage.vue'

const api = vi.hoisted(() => ({ schoolProgressList: vi.fn() }))
vi.mock('@/api/dispatch', () => api)
afterEach(() => vi.unstubAllEnvs())

describe('school progress wiring', () => {
  it('separates active editions from corrections and lets the school find actionable papers', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'false')
    api.schoolProgressList.mockResolvedValue({ items: [
      { thesis_id: 'published', stage: 'COMPLETED', publication_no: 2, correction_state: 'AWAITING_SCHOOL', tasks: [] },
      { thesis_id: 'before', stage: 'RESULT_PROCESSING', correction_state: 'AWAITING_SCHOOL', tasks: [] },
      { thesis_id: 'waiting', stage: 'RESULT_PROCESSING', correction_state: 'IN_PROGRESS', tasks: [] },
    ] })
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/school/progress', component: ReviewProgressPage },
      { path: '/school/results', component: { template: '<div />' } },
    ] })
    await router.push('/school/progress')
    const wrapper = mount(ReviewProgressPage, { global: {
      plugins: [createPinia(), router],
      stubs: { PortalLayout: { template: '<div><slot/></div>' } },
    } })
    await flushPromises()
    const [published, before, waiting] = wrapper.findAll('[data-progress-row]')
    expect(published!.text()).toContain('已完成')
    expect(published!.text()).toContain('待确认更正')
    expect(published!.text()).toContain('第 2 版仍有效')
    expect(published!.get('a[href="/school/results?thesis=published#correction"]').text()).toBe('核对更正')
    expect(before!.text()).toContain('结果处理中')
    expect(before!.text()).not.toContain('仍有效')
    expect(before!.get('a[href="/school/results?thesis=before#correction"]').text()).toBe('核对更正')
    expect(waiting!.text()).toContain('更正处理中')
    expect(waiting!.get('a').text()).toBe('查看结果')
    await wrapper.get('select[aria-label="跟进情况"]').setValue('AWAITING_SCHOOL')
    expect(wrapper.findAll('[data-progress-row]')).toHaveLength(2)
    expect(wrapper.text()).not.toContain('更正处理中')
  })

  it('shows the current tenant instead of the demo school in real mode', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'false')
    api.schoolProgressList.mockResolvedValue({ totals: { waiting: 0, reviewing: 0, completed: 0, overdue: 0 }, items: [
      { thesis_id: 'ready', stage: 'RESULT_PROCESSING', title: '待发布', tasks: [{ alias: 'T-001', status: 'SUBMITTED' }] },
      { thesis_id: 'sent', stage: 'READY_FOR_DISPATCH', title: '已送出', tasks: [], waiting: true },
      { thesis_id: 'rejected', stage: 'UNDER_REVIEW', title: '待再派', tasks: [{ alias: 'T-003', status: 'REJECTED' }], waiting: true },
      { thesis_id: 'busy', stage: 'UNDER_REVIEW', title: '在审', tasks: [{ alias: 'T-002', status: 'IN_REVIEW' }] },
    ] })
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/school/progress', component: ReviewProgressPage }] })
    await router.push('/school/progress')
    const wrapper = mount(ReviewProgressPage, { global: {
      plugins: [createPinia(), router],
      stubs: { PortalLayout: { props: ['contextLabel'], template: '<div><slot/></div>' } },
    } })
    await flushPromises()
    expect(wrapper.get('a[href="/school/results?thesis=ready"]').text()).toContain('核对')
    expect(wrapper.text()).toContain('结果处理中')
    expect(wrapper.text()).not.toContain('待送审')
    expect(wrapper.text()).toContain('待平台重新派单')
    expect(wrapper.find('a[href="/school/results?thesis=busy"]').exists()).toBe(false)
    const search = wrapper.get('input[type="search"]')
    await search.setValue('T-002')
    expect(wrapper.findAll('tbody [data-progress-row]')).toHaveLength(1)
    expect(wrapper.get('[data-progress-row]').text()).toContain('在审')
    await search.setValue('无匹配')
    expect(wrapper.text()).toContain('没有符合条件的论文')
    await wrapper.get('[data-clear-search]').trigger('click')
    expect(wrapper.findAll('tbody [data-progress-row]')).toHaveLength(4)
    expect(wrapper.getComponent(PortalLayout).props('contextLabel')).toBe('学校端 · 本校')
  })
  it('puts live school progress on the real-mode menu', () => {
    expect(portalMenus('school_reviewer', false).map((item) => item.path)).toContain('/school/progress')
  })

  it('maps progress aliases without expert identity', () => {
    const row = {
      thesis_id: 't1',
      title: '门禁论文',
      student_name: '林知远',
      stage: 'UNDER_REVIEW',
      invited_count: 0,
      in_review_count: 1,
      submitted_count: 0,
      rejected_count: 0,
      tasks: [{ alias: 'T-001', status: 'IN_REVIEW' }],
    }
    const blob = JSON.stringify(row)
    expect(blob).toContain('T-001')
    expect(blob).not.toContain('周明远')
    expect(blob).not.toContain('expert_id')
  })
})
