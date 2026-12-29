import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { enableAutoUnmount, flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ listBatches: vi.fn(), getBatchCloseout: vi.fn(), getSchoolReviewRule: vi.fn(), createBatch: vi.fn(), updateBatch: vi.fn(), openBatch: vi.fn(), closeBatch: vi.fn(), archiveBatch: vi.fn() }))
vi.mock('@/api/schoolOperations', () => api)
const programs = vi.hoisted(() => ({ listProgramVersions: vi.fn(async (): Promise<unknown[]> => []), pinPrograms: vi.fn() }))
vi.mock('@/api/schoolPrograms', () => programs)
import Page from '../pages/BatchRulesPage.vue'

enableAutoUnmount(afterEach)
afterEach(() => vi.unstubAllEnvs())
beforeEach(() => { vi.stubEnv('VITE_DEMO_MODE', 'false'); vi.resetAllMocks(); api.listBatches.mockResolvedValue([]); api.getSchoolReviewRule.mockResolvedValue({ version: 'pilot-single-v1', required_experts: 1, mode: 'sum_dimensions', dimensions: [{ key: 'topicValue', label: '选题价值', max_score: 15 }], bands: [] }) })

const draft = { id: 'batch-1', code: '2027-spring', name: '2027 春季', status: 'DRAFT', start_at: null, end_at: null, rule_version: 1, version: 3, allowed_actions: ['EDIT', 'OPEN'] }
async function page(path = '/school/batch-rules') {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/school/batch-rules', component: Page }] })
  await router.push(path)
  const wrapper = mount(Page, { global: { plugins: [createPinia(), router], stubs: { RouterLink:RouterLinkStub, PortalLayout: { template: '<div><slot/></div>' } } } })
  await flushPromises()
  return wrapper
}

it('shows live empty and error states without demo fees or versions', async () => {
  api.listBatches.mockResolvedValueOnce([draft]).mockRejectedValueOnce(new Error('加载失败')).mockResolvedValueOnce([])
  const wrapper = await page()
  expect(wrapper.text()).toContain('2027 春季')
  expect(wrapper.text()).toContain('pilot-single-v1')
  expect(wrapper.text()).not.toContain('¥300')
  expect(wrapper.text()).not.toContain('DEMO-2026')
  await wrapper.get('[data-action="reload-batches"]').trigger('click')
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('加载失败')
  expect(wrapper.text()).not.toContain('2027 春季')
  await wrapper.get('[data-action="reload-batches"]').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('尚无送审批次')
})

it('blocks an empty program selection and shows counts for the current school scope', async () => {
  api.listBatches.mockResolvedValue([draft])
  const catalog = { id: 'restricted', year: 2027, revision: 2, count: 3, active_count: 2, selectable_count: 0 }
  programs.listProgramVersions.mockResolvedValueOnce([catalog, { ...catalog, id: 'available', revision: 1, selectable_count: 1 }])
  const w = await page()
  await w.get('[data-action="batch-settings"]').trigger('click')
  await w.findAll('[aria-label="批次设置"] button')[1]!.trigger('click')
  await flushPromises()
  const pin = w.get('.pin')
  await pin.get('select').setValue('restricted')
  expect(pin.text()).toContain('启用 2')
  expect(pin.text()).toContain('当前可选 0')
  expect(pin.get('button').attributes('disabled')).toBeDefined()
  await pin.get('select').setValue('available')
  expect(pin.text()).toContain('当前可选 1')
  programs.pinPrograms.mockRejectedValueOnce({ response: { status: 422, data: { message: '该版目录当前没有可选专业' } } })
  programs.listProgramVersions.mockResolvedValueOnce([{ ...catalog, id: 'available', revision: 1 }])
  await pin.get('button').trigger('click')
  await flushPromises()
  expect(programs.pinPrograms).toHaveBeenCalledWith(draft.id, 'available', draft.version)
  expect(pin.get('[role="alert"]').text()).toContain('该版目录当前没有可选专业')
  expect(pin.text()).toContain('当前可选 0')
  expect(pin.get('button').attributes('disabled')).toBeDefined()
})

it('shows the server rule read-only and never offers a rule editor', async () => {
  const wrapper = await page()
  expect(api.getSchoolReviewRule).toHaveBeenCalledOnce()
  expect(wrapper.text()).toContain('选题价值')
  expect(wrapper.find('[data-action="edit-rule"]').exists()).toBe(false)
})

it.each([
  ['OPEN', 'CLOSE_SUBMISSIONS', 'close-batch', '已有草稿仍可编辑和提交', api.closeBatch],
  ['SUBMISSION_CLOSED', 'ARCHIVE', 'archive-batch', '未结异议', api.archiveBatch],
] as const)('confirms the named batch and consequences before %s changes', async (status, action, button, message, command) => {
  api.listBatches.mockResolvedValue([{ ...draft, status, allowed_actions:[action] }])
  const wrapper = await page()
  const target = wrapper.get('[data-action=' + button + ']')
  expect(wrapper.text()).not.toContain(status)
  await target.trigger('click')
  await flushPromises()
  const dialog = wrapper.get('[role=alertdialog]')
  expect(dialog.text()).toContain(draft.name)
  expect(dialog.text()).toContain('不能重新开放')
  expect(dialog.text()).toContain(message)
  expect(dialog.get('[autofocus]').text()).toBe('取消')
  expect(command).not.toHaveBeenCalled()
  await dialog.get('[data-action=cancel-batch-command]').trigger('click')
  expect(wrapper.find('[role=alertdialog]').exists()).toBe(false)
  await target.trigger('click')
  await flushPromises()
  await wrapper.get('[role=alertdialog]').trigger('cancel')
  expect(wrapper.find('[role=alertdialog]').exists()).toBe(false)
  expect(command).not.toHaveBeenCalled()
  await target.trigger('click')
  await flushPromises()
  await wrapper.get('[data-action=confirm-batch-command]').trigger('click')
  await flushPromises()
  expect(wrapper.find('[role=alertdialog]').exists()).toBe(false)
  expect(command).toHaveBeenCalledExactlyOnceWith(draft.id, draft.version, expect.objectContaining({idempotencyKey:expect.any(String)}))
})

it('uses allowed actions and current version, refreshing the server state on conflict', async () => {
  api.listBatches.mockResolvedValueOnce([draft]).mockResolvedValueOnce([{ ...draft, status: 'OPEN', version: 4, allowed_actions: ['CLOSE_SUBMISSIONS'] }])
  api.openBatch.mockRejectedValueOnce({ response: { status: 409 } })
  const wrapper = await page()
  expect(wrapper.find('[data-action="open-batch"]').exists()).toBe(true)
  expect(wrapper.find('[data-action="archive-batch"]').exists()).toBe(false)
  await wrapper.get('[data-action="open-batch"]').trigger('click')
  await flushPromises()
  expect(api.openBatch).toHaveBeenCalledWith('batch-1', 3, expect.objectContaining({ idempotencyKey: expect.any(String) }))
  expect(api.listBatches).toHaveBeenCalledTimes(2)
  expect(wrapper.find('[data-action="open-batch"]').exists()).toBe(false)
  expect(wrapper.find('[data-action="close-batch"]').exists()).toBe(true)
})

it('links to one roster and keeps only the active batch panel visible', async () => {
  api.listBatches.mockResolvedValue([draft, {...draft,id:'other',name:'秋季'}])
  api.getBatchCloseout.mockResolvedValue({unpublished:[], objections:[], corrections:[], not_started:[]})
  const w = await page()
  const [first, second] = w.findAll('[data-batch-row]')
  expect(second!.getComponent(RouterLinkStub).props('to')).toEqual({path:'/school/members',query:{batchId:'other'}})
  await first!.get('[data-action="batch-settings"]').trigger('click')
  expect(first!.find('[data-batch-deadlines]').exists()).toBe(true)
  await first!.get('[data-batch-deadlines] input').setValue('4')
  const tabs = first!.findAll('[aria-label="批次设置"] button')
  await tabs[1]!.trigger('click')
  await tabs[0]!.trigger('click')
  expect(first!.get<HTMLInputElement>('[data-batch-deadlines] input').element.value).toBe('4')
  await second!.get('[data-action="batch-closeout"]').trigger('click')
  await flushPromises()
  expect(first!.find('[data-batch-deadlines]').exists()).toBe(false)
  expect(second!.find('[data-closeout]').exists()).toBe(true)
  await w.get('[data-batch-search]').setValue('春季')
  await w.get('[data-batch-search]').setValue('')
  expect(w.find('[data-closeout]').exists()).toBe(false)
})

it('shows the actual archive blocker and opens the matching checklist after refresh', async () => {
  api.listBatches.mockResolvedValue([{...draft,status:'SUBMISSION_CLOSED',allowed_actions:['ARCHIVE']}])
  api.archiveBatch.mockRejectedValueOnce({response:{status:409,data:{code:'STATE_TRANSITION_DENIED',message:'批次仍有未完成论文'}}})
  api.getBatchCloseout.mockResolvedValue({unpublished:[], objections:[], corrections:[], not_started:[]})
  const w = await page()
  await w.get('[data-action="archive-batch"]').trigger('click')
  await flushPromises()
  await w.get('[data-action="confirm-batch-command"]').trigger('click')
  await flushPromises()
  expect(w.get('[role="alert"]').text()).toContain('批次仍有未完成论文')
  expect(api.getBatchCloseout).toHaveBeenCalledWith(draft.id)
  expect(api.archiveBatch).toHaveBeenCalledTimes(1)
})

it('creates a batch with ISO times and edits only the draft version', async () => {
  api.listBatches.mockResolvedValue([draft])
  api.createBatch.mockResolvedValue(draft)
  api.updateBatch.mockResolvedValue({ ...draft, version: 4 })
  const wrapper = await page()
  await wrapper.get('[data-action="new-batch"]').trigger('click')
  await wrapper.get('[data-field="batch-code"]').setValue('2028-spring')
  await wrapper.get('[data-field="batch-name"]').setValue('2028 春季')
  await wrapper.get('[data-field="start-at"]').setValue('2028-03-01T09:00')
  await wrapper.get('[data-action="submit-batch"]').trigger('click')
  await flushPromises()
  expect(api.createBatch).toHaveBeenCalledWith(expect.objectContaining({
    code: '2028-spring', name: '2028 春季', start_at: expect.stringMatching(/^2028-03-01T/), end_at: null,
  }), expect.objectContaining({ idempotencyKey: expect.any(String) }))
  await wrapper.get('[data-action="edit-batch"]').trigger('click')
  await wrapper.get('[data-field="batch-name"]').setValue('2027 春季修订')
  await wrapper.get('[data-action="submit-batch"]').trigger('click')
  await flushPromises()
  expect(api.updateBatch).toHaveBeenCalledWith('batch-1', expect.objectContaining({ name: '2027 春季修订', expected_version: 3 }))
})

it('discards the old edit form when a conflict finds the batch already open', async () => {
  api.listBatches.mockResolvedValueOnce([draft]).mockResolvedValueOnce([{
    ...draft, name: '已开放批次', status: 'OPEN', version: 4, allowed_actions: ['CLOSE_SUBMISSIONS'],
  }])
  api.updateBatch.mockRejectedValueOnce({ response: { status: 409 } })
  const wrapper = await page()
  await wrapper.get('[data-action="edit-batch"]').trigger('click')
  await wrapper.get('[data-field="batch-name"]').setValue('过期编辑')
  await wrapper.get('[data-action="submit-batch"]').trigger('click')
  await flushPromises()

  expect(api.updateBatch).toHaveBeenCalledWith('batch-1', expect.objectContaining({ name: '过期编辑', expected_version: 3 }))
  expect(api.listBatches).toHaveBeenCalledTimes(2)
  expect(wrapper.find('.batch-form').exists()).toBe(false)
  expect(wrapper.get('[role="alert"]').text()).toContain('数据已变更')
  expect(wrapper.text()).toContain('已开放批次')
  expect(wrapper.find('[data-action="edit-batch"]').exists()).toBe(false)
})

it('requires reopening a refreshed draft after an edit conflict', async () => {
  api.listBatches.mockResolvedValueOnce([draft]).mockResolvedValueOnce([{
    ...draft, name: '服务端修订', version: 4,
  }]).mockResolvedValueOnce([{ ...draft, name: '再次修订', version: 5 }])
  api.updateBatch.mockRejectedValueOnce({ response: { status: 409 } }).mockResolvedValueOnce({ ...draft, version: 5 })
  const wrapper = await page()
  await wrapper.get('[data-action="edit-batch"]').trigger('click')
  await wrapper.get('[data-field="batch-name"]').setValue('过期编辑')
  await wrapper.get('[data-action="submit-batch"]').trigger('click')
  await flushPromises()

  expect(wrapper.find('.batch-form').exists()).toBe(false)
  expect(wrapper.get('[role="alert"]').text()).toContain('数据已变更')
  await wrapper.get('[data-action="edit-batch"]').trigger('click')
  expect((wrapper.get('[data-field="batch-name"]').element as HTMLInputElement).value).toBe('服务端修订')
  await wrapper.get('[data-field="batch-name"]').setValue('再次修订')
  await wrapper.get('[data-action="submit-batch"]').trigger('click')
  await flushPromises()

  expect(api.updateBatch).toHaveBeenCalledTimes(2)
  expect(api.updateBatch).toHaveBeenLastCalledWith('batch-1', expect.objectContaining({ name: '再次修订', expected_version: 4 }))
})

it('clears a stale conflict warning after an explicit successful refresh', async () => {
  api.listBatches.mockResolvedValue([draft])
  api.updateBatch.mockRejectedValueOnce({ response: { status: 409 } })
  const wrapper = await page()
  await wrapper.get('[data-action="edit-batch"]').trigger('click')
  await wrapper.get('[data-field="batch-name"]').setValue('过期编辑')
  await wrapper.get('[data-action="submit-batch"]').trigger('click')
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('数据已变更')
  await wrapper.get('[data-action="reload-batches"]').trigger('click')
  await flushPromises()
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
})

it('separates eligible students without a draft from papers waiting for publication', async () => {
  api.listBatches.mockResolvedValue([draft])
  api.getBatchCloseout.mockResolvedValue({
    unpublished: [], objections: [], corrections: [],
    not_started: [{ student_no: 'S101', student_name: '许夏', supervisor_name: '赵老师' }],
  })
  const wrapper = await page()
  await wrapper.findAll('button').find(b => b.text() === '收尾核对')!.trigger('click')
  await flushPromises()
  const list = wrapper.get('[data-closeout]')
  expect(list.text()).toContain('有效资格未建稿 · 1')
  expect(list.text()).toContain('许夏 · S101')
  expect(list.text()).toContain('赵老师')
  expect(list.text()).toContain('未发布论文 · 0')
  expect(list.get('[aria-pressed="true"]').text()).toContain('有效资格未建稿')
  expect(list.text()).toContain('未建稿不阻止归档')
  await list.findAll('button').find(b => b.text().includes('未发布论文'))!.trigger('click')
  expect(list.text()).not.toContain('许夏')
  expect(list.text()).toContain('关闭新增')
  expect(list.text()).toContain('没有未发布论文')
  api.getBatchCloseout.mockResolvedValueOnce({
    unpublished: [{ id:'paper', thesis_id:'paper', title:'已建草稿', status:'DRAFT' }],
    objections: [{ id:'obj', thesis_id:'other', title:'待答复论文', status:'PROCESSING' }],
    corrections: [], not_started: [],
  })
  await list.findAll('button').find(b => b.text() === '刷新清单')!.trigger('click')
  await flushPromises()
  expect(list.getComponent(RouterLinkStub).props('to')).toEqual({path:'/school/preparation',query:{thesis:'paper'}})
  await list.findAll('button').find(b => b.text().includes('未结异议'))!.trigger('click')
  expect(list.text()).not.toContain('已建草稿')
  expect(list.getComponent(RouterLinkStub).props('to')).toEqual({path:'/school/objections',query:{objection:'obj'}})
})

it('returns to the same batch and completed group even when other papers remain', async () => {
  api.listBatches.mockResolvedValue([{...draft, id:'other'}, draft])
  api.getBatchCloseout.mockResolvedValue({
    unpublished: [{ id:'t', thesis_id:'paper-id-1', title:'同题论文', status:'RESULT_PROCESSING' }],
    objections: [], corrections: [], not_started: [],
  })
  const w = await page('/school/batch-rules?closeout=batch-1&group=corrections')
  expect(api.getBatchCloseout).toHaveBeenCalledWith(draft.id)
  const panel = w.get('[data-closeout]')
  expect(panel.text()).toContain('没有待确认更正')
  await panel.findAll('button').find(b => b.text().includes('未发布论文'))!.trigger('click')
  await flushPromises()
  expect(panel.text()).toContain('paper-id')
  expect(w.vm.$route.query).toMatchObject({closeout: draft.id, group: 'unpublished'})
  await w.get('[data-batch-row="batch-1"] [data-action="batch-closeout"]').trigger('click')
  await flushPromises()
  expect(w.vm.$route.query.closeout).toBeUndefined()
})

it('locates a batch by code and state while keeping the scoring reference collapsed',async()=>{
  api.listBatches.mockResolvedValue([draft,{...draft,id:'two',code:'autumn',name:'秋季',status:'OPEN'}])
  const w=await page()
  expect(w.get('details[data-review-rule]').attributes('open')).toBeUndefined()
  await w.get('[data-batch-search]').setValue('AUT')
  expect(w.findAll('[data-batch-row]').map(r=>r.attributes('data-batch-row'))).toEqual(['two'])
  await w.get('[data-batch-status]').setValue('DRAFT')
  expect(w.find('[data-batch-row]').exists()).toBe(false)
  await w.get('[data-batch-search]').setValue('')
  expect(w.get('[data-batch-row]').text()).toContain('2027 春季')
})
