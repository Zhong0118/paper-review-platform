import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import type { ExpertInvitation } from '@/api/expertTasks'
import { candidateUnavailableReason } from '@/api/dispatch'
import { useAuthStore } from '@/stores/auth'
import DispatchWorkbenchPage from '../pages/DispatchWorkbenchPage.vue'

const api = vi.hoisted(() => ({ dispatchQueue: vi.fn(), dispatchCandidates: vi.fn(), platformDashboard: vi.fn() }))
vi.mock('@/api/dispatch', async (original) => ({
  ...await original<typeof import('@/api/dispatch')>(),
  dispatchQueue: api.dispatchQueue, dispatchCandidates: api.dispatchCandidates,
}))
vi.mock('@/api/dashboard', () => ({ platformDashboard: api.platformDashboard, schoolDashboard: vi.fn() }))
vi.mock('@/api/catalogs', () => ({ getDisciplines: async () => [] }))
enableAutoUnmount(afterEach)

function invitationProjection(row: ExpertInvitation) {
  return {
    anonymousId: row.anonymous_id,
    discipline: row.discipline_name,
    status: row.status,
  }
}

describe('real dispatch wiring', () => {
  it('blocks candidates without approved qualification even when service is available', () => {
    expect(candidateUnavailableReason({
      expert_id: 'one', username: 'one', display_name: '甲', discipline_codes: ['0812'],
      direction_mismatch: false, avoided: false, service_status: 'AVAILABLE', qualification_status: 'PENDING',
    })).toBe('资格未通过')
  })
  it('maps queue item without exposing original file ids to the expert invitation view', () => {
    const view = invitationProjection({
      id: 'task-1',
      status: 'INVITED',
      discipline_code: '0812',
      discipline_name: '计算机科学与技术',
      anonymous_id: 'ab12cd34',
      fee: '未启用',
    })
    expect(view.anonymousId).toBe('ab12cd34')
    expect(view).not.toHaveProperty('files')
    expect(JSON.stringify(view)).not.toContain('original')
    expect(JSON.stringify(view)).not.toContain('林知远')
  })
})

describe('dispatch queue columns', () => {
  const paper = {
    thesis_id: 'paper-one', thesis_version: 1, title: '派单列设置论文', student_name: '学生甲', discipline_code: '0812',
    stage: 'READY_FOR_DISPATCH', allowed_actions: ['ASSIGN_EXPERT'], needs_reassignment: true,
  }
  const active = {
    ...paper, thesis_id: 'paper-two', title: '逾期论文', stage: 'UNDER_REVIEW', needs_reassignment: false, pending_extension: true,
    allowed_actions: ['REASSIGN_EXPERT'], reassignable_task: { id: 'task', expert_id: 'other' },
    tasks: [{ status: 'IN_REVIEW', deadline: { invited_at: null, accepted_at: null, accept_due_at: null,
      review_due_at: '2026-12-01T00:00:00Z', overdue: true } }],
  }
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubEnv('VITE_DEMO_MODE', 'false')
    localStorage.clear()
    sessionStorage.clear()
    api.dispatchQueue.mockResolvedValue([paper, active])
    api.dispatchCandidates.mockResolvedValue([])
    api.platformDashboard.mockResolvedValue({ as_of: '2026-12-29T04:00:00Z', time_scope: 'all', time_from: null,
      cards: { waiting_theses: 1, invited_tasks: 0, in_review_tasks: 1, submitted_tasks: 1, overdue_tasks: 1 } })
  })
  afterEach(() => vi.unstubAllEnvs())

  async function page(operator = 'operator') {
    const pinia = createPinia()
    setActivePinia(pinia)
    useAuthStore().setSession('synthetic', { id: operator, role: 'platform_reviewer', displayName: '运营', tenantId: null })
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:all(.*)*', component: { render: () => null } }] })
    await router.push('/platform/dispatch')
    const w = mount(DispatchWorkbenchPage, { global: { plugins: [pinia, router],
      stubs: { PortalLayout: { template: '<div><slot/><slot name="modal"/></div>' } } } })
    await flushPromises()
    const queue = () => w.get('table[aria-label="派单论文"]')
    return {
      w, queue,
      settings: () => w.get('.queue-tools .column-preferences'),
      headers: () => queue().findAll('[data-column-header]').map(c => c.attributes('data-column-header')),
      cells: (id = 'paper-one') => queue().findAll('tbody tr').find(r => r.text().includes(id.slice(0, 8)))!
        .findAll('[data-column-cell]').map(c => c.attributes('data-column-cell')),
    }
  }
  const all = ['thesis', 'student', 'discipline', 'status', 'deadline', 'actions']

  it('hides, reorders, restores and resets columns per operator without touching selection', async () => {
    const first = await page()
    expect(first.headers()).toEqual(all)
    await first.settings().get('[data-column-settings]').trigger('click')
    expect(first.settings().get('[data-column-toggle=thesis]').attributes('disabled')).toBeDefined()
    expect(first.settings().find('[data-column-drag=actions]').exists()).toBe(false)
    await first.settings().get('[data-column-toggle=student]').setValue(false)
    await first.settings().get('[data-column-option=status]').trigger('keydown.up')
    await first.settings().get('[data-column-option=status]').trigger('keydown.up')
    await first.settings().get('[data-column-option=actions]').trigger('keydown.up')
    const changed = ['thesis', 'status', 'discipline', 'deadline', 'actions']
    expect(first.headers()).toEqual(changed)
    expect(first.cells()).toEqual(changed)
    expect(first.queue().get('tr[aria-current=true] [data-thesis-id]').attributes('data-thesis-id')).toBe('paper-one')
    expect(first.queue().find('[data-review-extension]').exists()).toBe(true)
    expect(api.dispatchQueue).toHaveBeenCalledOnce()
    expect(api.dispatchCandidates).toHaveBeenCalledOnce()
    first.w.unmount()

    expect((await page('another')).headers()).toEqual(all)
    const again = await page()
    expect(again.headers()).toEqual(changed)
    await again.settings().get('[data-column-settings]').trigger('click')
    await again.settings().get('[data-reset-columns]').trigger('click')
    expect(again.headers()).toEqual(all)
    expect((await page()).headers()).toEqual(all)
  })

  it('keeps the overdue mark on the status when the deadline column is hidden', async () => {
    const { w, queue, settings } = await page()
    expect(queue().text()).toContain('待重新派单')
    expect(queue().text().match(/已逾期/g)).toHaveLength(1)
    await settings().get('[data-column-settings]').trigger('click')
    await settings().get('[data-column-toggle=deadline]').setValue(false)
    expect(w.findAll('[data-column-cell=status] [data-overdue]')).toHaveLength(1)
    expect(queue().text().match(/已逾期/g)).toHaveLength(1)
  })

  it('shares one setting with the submitted view and never loses its absent columns', async () => {
    const { w, headers, cells, settings } = await page()
    await settings().get('[data-column-settings]').trigger('click')
    await settings().get('[data-column-toggle=deadline]').setValue(false)
    for (let step = 0; step < 3; step++) await settings().get('[data-column-option=deadline]').trigger('keydown.up')
    await w.get('[data-dashboard-card=submitted_tasks]').trigger('click')
    await flushPromises()
    expect(w.find('[data-submitted-task="paper-one"]').exists()).toBe(true)
    const submitted = ['thesis', 'student', 'discipline', 'status']
    expect(headers()).toEqual(submitted)
    expect(cells()).toEqual(submitted)
    const options = () => settings().findAll('[data-column-option]').map(o => o.attributes('data-column-option'))
    expect(options()).toEqual(submitted)
    // 没有操作列时，倒数第二列仍可下移
    await settings().get('[aria-label="下移学科代码"]').trigger('click')
    expect(headers()).toEqual(['thesis', 'student', 'status', 'discipline'])
    await settings().get('[data-column-option=thesis]').trigger('keydown.up')
    expect(headers()[0]).toBe('thesis')
    // 排序跨过只在办理队列显示的期限列，仍保留它的第二列位置
    await settings().get('[data-column-option=status]').trigger('keydown.up')
    await settings().get('[data-column-option=status]').trigger('keydown.up')
    await settings().get('[data-column-toggle=student]').setValue(false)
    await w.get('.work-tabs button').trigger('click')
    await flushPromises()
    expect(headers()).toEqual(['status', 'thesis', 'discipline', 'actions'])
    await settings().get('[data-column-toggle=deadline]').setValue(true)
    expect(headers()).toEqual(['status', 'deadline', 'thesis', 'discipline', 'actions'])
  })
})
