import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import ExtensionPanel from '../components/ExtensionPanel.vue'
import DispatchWorkbenchPage from '../pages/DispatchWorkbenchPage.vue'
import BatchDeadlines from '@/modules/school/components/BatchDeadlines.vue'
import type { ReviewBatch } from '@/api/schoolOperations'

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), saveDeadlines: vi.fn() }))
vi.mock('@/api/request', () => ({ httpApi: api }))
vi.mock('@/api/schoolOperations', () => ({ saveDeadlines: api.saveDeadlines }))
beforeEach(() => {
  vi.resetAllMocks()
  api.get.mockResolvedValue([])
})
afterEach(() => vi.restoreAllMocks())

it('keeps approval open until the receipt and pending count arrive and reloads the queue once', async () => {
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: DispatchWorkbenchPage }] })
  await router.push('/')
  let approve!: () => void, refreshed!: (records: unknown[]) => void
  api.post.mockReturnValueOnce(new Promise<void>(resolve => { approve = resolve }))
  api.get.mockImplementation((url: string) => {
    if (url !== '/platform-review/task-extensions') return []
    if (!api.post.mock.calls.length) return [{ id: 'r', task_id: 't', status: 'PENDING', actionable: true, can_approve: true }]
    return new Promise<unknown[]>(resolve => { refreshed = resolve })
  })
  const w = mount(DispatchWorkbenchPage, { global: { plugins: [createPinia(), router],
    stubs: { PortalLayout: { template: '<div><slot/></div>' }, TaskProgressSummary: true } } })
  try {
    await flushPromises()
    const toggle = w.get<HTMLButtonElement>('[data-extension-toggle]')
    await toggle.trigger('click')
    await flushPromises()
    await w.get('[data-extension-panel] input').setValue('可延长')
    await w.get('[data-extension-panel] button.primary').trigger('click')
    expect(toggle.element.disabled).toBe(true)
    approve()
    await flushPromises()
    expect(toggle.element.disabled).toBe(true)
    refreshed([])
    await flushPromises()
    expect(w.get('[data-extension-panel] [role=status]').text()).toContain('已批准')
    expect(toggle.text()).toContain('0')
    expect(toggle.element.disabled).toBe(false)
    expect(api.post).toHaveBeenCalledOnce()
    expect(api.get.mock.calls.filter(([path]) => path === '/platform-review/dispatch-queue')).toHaveLength(2)
  } finally { w.unmount(); vi.unstubAllEnvs() }
})

it('sends an explicit empty deadline independently of the other clock', async () => {
  const w = mount(BatchDeadlines, {
    props: { batch: { id: 'b', version: 7, review_days: 5, accept_days: 2 } as ReviewBatch },
  })
  const fields = w.findAll('input')
  await fields[0].setValue('')
  await fields[1].setValue('4')
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(api.saveDeadlines).toHaveBeenCalledWith('b', 7, null, 4)
  expect(w.emitted('saved')).toHaveLength(1)
})

it('keeps Beijing wall time independent of machine timezone and allows retry after rejection', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-02-18T00:00:00Z'))
  const w = mount(ExtensionPanel, { props: { taskId: 't', canRequest: true } })
  await flushPromises()
  await w.get('[type=datetime-local]').setValue('2027-02-20T15:15')
  await w.get('input[maxlength]').setValue('申请延长')
  api.post.mockRejectedValueOnce({ response: { data: { message: '期限过早' } } })
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(w.get('[role=alert]').text()).toBe('期限过早')
  expect(w.find('form').exists()).toBe(true)
  expect(api.post).toHaveBeenCalledWith(
    '/expert/tasks/t/extensions',
    { requested_due_at: '2027-02-20T07:15:00.000Z', reason: '申请延长' },
    expect.objectContaining({ idempotencyKey: expect.any(String) }),
  )
})

it('preserves terminal pending history without offering approval', async () => {
  api.get.mockResolvedValue([
    { id: 'r', task_id: 't', status: 'PENDING', actionable: false, reason: '测试' },
  ])
  const w = mount(ExtensionPanel)
  await flushPromises()
  expect(w.text()).toContain('任务已结束（未审批）')
  expect(w.find('input').exists()).toBe(false)
  expect(w.text()).not.toContain('批准延期')
})

it('focuses the selected request and only allows rejection after the requested time has passed', async () => {
  api.get.mockResolvedValue([
    { id: 'r1', task_id: 'other', status: 'PENDING', actionable: true, title: '另一篇' },
    { id: 'r2', task_id: 'mine', status: 'PENDING', actionable: true, title: '本篇', can_approve: false },
  ])
  const w = mount(ExtensionPanel, { props: { focusTaskId: 'mine' } })
  await flushPromises()
  expect(w.text()).toContain('本篇')
  expect(w.text()).not.toContain('另一篇')
  expect(w.emitted('pendingCount')).toEqual([[2]])
  await w.get('input').setValue('申请时间已过')
  expect(w.text()).not.toContain('批准延期')
  await w.findAll('button').find(b => b.text() === '驳回申请')!.trigger('click')
  expect(api.post).toHaveBeenCalledWith('/platform-review/task-extensions/r2:decide',
    {status:'REJECTED', reason:'申请时间已过'}, expect.anything())
})

it('checks the Beijing deadline and clears the form when switching tasks', async () => {
  const w = mount(ExtensionPanel, { props: { taskId: 't1', canRequest: true, dueIso:'2090-01-01T10:00:00Z' } })
  await flushPromises()
  await w.get('[type=datetime-local]').setValue('2090-01-01T18:00')
  await w.get('input[maxlength]').setValue('仅第一篇')
  await w.get('form').trigger('submit')
  expect(api.post).not.toHaveBeenCalled()
  expect(w.text()).toContain('晚于')
  await w.setProps({ taskId: 't2' })
  await flushPromises()
  expect(api.get).toHaveBeenLastCalledWith('/expert/tasks/t2/extensions')
  expect(w.get('input[maxlength]').element).toHaveProperty('value', '')
})
