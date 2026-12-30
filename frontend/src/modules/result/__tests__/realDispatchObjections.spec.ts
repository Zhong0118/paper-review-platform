import { createPinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import DispatchPage from '@/modules/dispatch/pages/DispatchWorkbenchPage.vue'
import PreparationPage from '@/modules/school/pages/PreparationListPage.vue'
import SchoolTable from '@/modules/school/components/SchoolThesisTable.vue'
import Candidates from '@/modules/dispatch/components/CandidateExpertTable.vue'
import StudentObjectionForm from '../components/StudentObjectionForm.vue'
import StudentPage from '../pages/StudentResultPage.vue'
import ObjectionPage from '@/modules/school/pages/ObjectionWorkbenchPage.vue'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { useAuthStore } from '@/stores/auth'

const api = vi.hoisted(() => ({ dispatchQueue: vi.fn(), dispatchCandidates: vi.fn(), assignExpert: vi.fn(), listTheses: vi.fn(), getThesis: vi.fn(), getPublishedResult: vi.fn(), listMyObjections: vi.fn(), listSchoolObjections: vi.fn(), getObjectionPublication: vi.fn(), resolveObjection: vi.fn(), createObjection: vi.fn(), reassignExpert: vi.fn(), listSchoolTheses: vi.fn(), getSchoolThesis: vi.fn(), terminateThesis: vi.fn() }))
vi.mock('@/api/dispatch', async (importOriginal) => ({ ...await importOriginal<typeof import('@/api/dispatch')>(), ...api }))
vi.mock('@/api/results', () => api)
vi.mock('@/api/catalogs', () => ({ getDisciplines: async () => [] }))
vi.mock('@/api/theses', () => api)
vi.mock('@/api/objections', () => api)
vi.mock('@/api/schoolReview', () => api)
vi.mock('@/modules/dispatch/components/ExtensionPanel.vue', () => ({
  default: { props: ['focusTaskId'], template: '<section data-extension-panel>{{ focusTaskId }}</section>' },
}))
enableAutoUnmount(afterEach)
afterEach(() => vi.unstubAllEnvs())
const queue = ['a', 'b'].map(id => ({ thesis_id: id, thesis_version: 4, title: `论文${id}`, stage: 'UNDER_REVIEW', allowed_actions: ['ASSIGN_EXPERT'], discipline_code: '0812' }))
const candidate = { expert_id: 'e', thesis_version: 4, candidate_version: 2, discipline_codes: ['0812'], direction_mismatch: false, avoided: false, service_status: 'AVAILABLE', qualification_status: 'APPROVED' }
const publishedRule = { version: 'pilot-single-v1', dimensions: [], required_experts: 1, mode: 'sum_dimensions', bands: [] }
const publishedOutcome = { code: 'PASS', label: '通过' }
beforeEach(() => {
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.resetAllMocks()
  api.dispatchQueue.mockResolvedValue(queue)
  api.dispatchCandidates.mockResolvedValue([candidate])
  const papers = queue.map(row => ({ id: row.thesis_id, stage: 'COMPLETED', allowed_actions: ['SUBMIT_OBJECTION'], recent_events: [], current_version: { title: row.title } }))
  api.listTheses.mockResolvedValue(papers)
  api.getThesis.mockImplementation(async id => papers.find(paper => paper.id === id))
  api.getPublishedResult.mockImplementation(async (id) => ({ thesis_id: id, total: 80, items: [], rule_snapshot: publishedRule, outcome: publishedOutcome }))
  api.listMyObjections.mockResolvedValue([])
  api.listSchoolObjections.mockResolvedValue([])
})
async function page(component: typeof StudentPage | typeof DispatchPage | typeof PreparationPage | typeof ObjectionPage) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component }] })
  await router.push('/?thesisId=a')
  const wrapper = mount(component, { global: { plugins: [createPinia(), router], stubs: { PortalLayout: { props: ['contextLabel', 'userName'], template: '<div><slot/><slot name="modal"/></div>' } } } })
  await flushPromises()
  return { wrapper, router }
}
it('finds the same paper by its displayed number in dispatch and objections, even with duplicate titles', async () => {
  const papers = ['5b0ac476-first', '6b09b201-other'].map(thesis_id => ({
    ...queue[0], thesis_id, title:'同名论文',
  }))
  api.dispatchQueue.mockResolvedValue(papers)
  api.listSchoolObjections.mockResolvedValue(papers.map((paper,i) => ({
    id:'objection-' + i, thesis_id:paper.thesis_id, thesis_title:paper.title, status:'PROCESSING',
  })))
  const { wrapper: dispatch } = await page(DispatchPage)
  await dispatch.get('[aria-label="搜索派单论文"]').setValue('5B0AC476')
  expect(dispatch.get('tbody').text()).toContain('5b0ac476')
  expect(dispatch.find('[data-thesis-id="6b09b201-other"]').exists()).toBe(false)
  const { wrapper: objections } = await page(ObjectionPage)
  await objections.get('[data-objection-search]').setValue('5B0AC476')
  expect(objections.text()).toContain('论文 5b0ac476')
  expect(objections.text()).not.toContain('6b09b201')
})

it('reopens rejected papers and allows assigning the next paper after refresh', async () => {
  api.dispatchQueue.mockResolvedValue([{ ...queue[0], needs_reassignment: true }, queue[1]])
  const { wrapper } = await page(DispatchPage)
  expect(wrapper.get('tbody').text()).toContain('待重新派单')
  expect(wrapper.find('[data-thesis-id="a"]').exists()).toBe(true)
  wrapper.getComponent(Candidates).vm.$emit('update:modelValue', ['e'])
  await flushPromises()
  expect(wrapper.get('[data-action="assign-experts"]').attributes('disabled')).toBeUndefined()
  api.dispatchQueue.mockResolvedValue([{ ...queue[0], allowed_actions: [] }, queue[1]])
  await wrapper.get('[data-action="assign-experts"]').trigger('click')
  await wrapper.get('[data-action="confirm-assign"]').trigger('click')
  await flushPromises()
  expect(api.assignExpert).toHaveBeenCalledWith('a', candidate, expect.anything())
  expect(wrapper.find('[data-thesis-id="a"]').exists()).toBe(false)
  wrapper.getComponent(Candidates).vm.$emit('update:modelValue', ['e'])
  await flushPromises()
  expect(wrapper.get('[data-action="assign-experts"]').attributes('disabled')).toBeUndefined()
})
it.each([{ direction_mismatch: true }, { service_status: 'UNAVAILABLE' }, { avoided: true }])('disables ineligible candidates %j', async (change) => {
  api.dispatchCandidates.mockResolvedValue([{ ...candidate, ...change }])
  const { wrapper } = await page(DispatchPage)
  expect(wrapper.getComponent(Candidates).props('rows')[0].rowType).toBe('conflicted')
})
it('does not present placeholder fees or completion statistics as real candidate data', async () => {
  const { wrapper } = await page(DispatchPage)
  const candidateTable = wrapper.getComponent(Candidates)
  expect(candidateTable.text()).not.toContain('费用标准')
  expect(candidateTable.text()).not.toContain('接单率')
  expect(candidateTable.text()).not.toContain('平均完成时间')
  expect(candidateTable.text()).not.toContain('¥ 0.00')
})
it('uses the current school context on the real objection page', async () => {
  const { wrapper } = await page(ObjectionPage)
  expect(wrapper.getComponent(PortalLayout).props('contextLabel')).toBe('学校端 · 本校')
})
it('returns focus to the same objection when cancelling a reply', async () => {
  api.listSchoolObjections.mockResolvedValue(['a', 'b'].map(id => ({ id, thesis_id:id, status:'PROCESSING' })))
  const { wrapper } = await page(ObjectionPage)
  document.body.append(wrapper.element)
  try {
    const second = wrapper.findAll('article')[1]!
    await second.get('.work-actions button').trigger('click')
    expect(document.activeElement).toBe(second.get('textarea').element)
    await second.get('form button[type=button]').trigger('click')
    expect(document.activeElement).toBe(second.get('.work-actions button').element)
    expect(api.resolveObjection).not.toHaveBeenCalled()
  } finally { wrapper.element.remove() }
})

it('binds a school reply to one objection and retains it after an error', async () => {
  const rows = ['a', 'b'].map(id => ({ id, thesis_id: id, student_name: '学生' + id, thesis_title: '论文' + id,
    status: 'PROCESSING', reason: '核对评语', request: '诉求' + id, publication_no: 2, current_publication_no: 3 }))
  api.listSchoolObjections.mockResolvedValue(rows)
  api.resolveObjection.mockRejectedValueOnce(new Error('提交失败')).mockResolvedValue({ status: 'RESOLVED', conclusion: '仅答复第二项' })
  const { wrapper } = await page(ObjectionPage)
  expect(wrapper.text()).toContain('诉求b')
  const [first, second] = wrapper.findAll('article')
  await second!.get('.work-actions button').trigger('click')
  expect(second!.text()).toContain('论文b')
  expect(second!.text()).toContain('当前结果为第 3 版')
  expect(second!.get('form').text()).toContain('针对第 2 版')
  await second!.get('textarea').setValue('  仅答复第二项  ')
  expect(first!.find('textarea').exists()).toBe(false)
  await second!.get('form').trigger('submit')
  await flushPromises()
  expect(api.resolveObjection).toHaveBeenCalledExactlyOnceWith('b', { channel: 'OFFLINE', conclusion: '仅答复第二项' })
  expect(second!.get('textarea').element.value.trim()).toBe('仅答复第二项')
  expect(wrapper.get('[role="alert"]').text()).toContain('提交失败')
  await second!.get('form').trigger('submit')
  await flushPromises()
  expect(second!.find('textarea').exists()).toBe(false)
  expect(second!.text()).toContain('已办结')
  expect(wrapper.get('[role="status"]').text()).toContain('学生b · 第 2 版异议已办结')
})

it('checks the exact objection edition in place and protects a pending answer', async () => {
  const row = { id: 'obj', thesis_id: 'paper', thesis_title: '论文甲', status: 'PROCESSING', publication_no: 1, current_publication_no: 2 }
  api.listSchoolObjections.mockResolvedValue([row, { ...row, id: 'old', publication_no: null }])
  const snapshot = {
    objection_id: 'obj', thesis_id: 'paper', publication_no: 1, published_at: '2026-09-10T12:00:00Z', total: 80,
    rule_snapshot: publishedRule, outcome: publishedOutcome,
    items: [{ alias: 'E-001', total: 80, scores: {}, recommendation: '通过', overall_comment: '首版的公开意见' }],
  }
  api.getObjectionPublication.mockResolvedValueOnce({ ...snapshot, publication_no: 2 })
    .mockResolvedValueOnce(snapshot)
  const { wrapper, router } = await page(ObjectionPage)
  expect(api.getObjectionPublication).not.toHaveBeenCalled()
  expect(wrapper.findAll('[data-objection-publication]')).toHaveLength(1)
  expect(wrapper.get('[data-objection-publication]').text()).toBe('核对第 1 版')
  await wrapper.get('.work-actions button').trigger('click')
  await wrapper.get('textarea').setValue('正在起草的结论')
  await wrapper.get('[data-objection-publication]').trigger('click')
  await flushPromises()
  expect(api.getObjectionPublication).toHaveBeenCalledWith('obj', expect.any(AbortSignal))
  expect(wrapper.text()).not.toContain('首版的公开意见')
  await wrapper.get('[data-source-preview] [role=alert] button').trigger('click')
  await flushPromises()
  const source = wrapper.get('[data-source-preview]')
  expect(wrapper.get('[data-objection-publication]').text()).toBe('收起第 1 版')
  expect(source.text()).toContain('第 1 版')
  expect(source.text()).toContain('首版的公开意见')
  expect(source.text()).toContain('80.0')
  expect(api.getPublishedResult).not.toHaveBeenCalled()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  try {
    await router.push(wrapper.get('article a').attributes('href')!)
    expect(confirm).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.path).toBe('/')
    expect(wrapper.get('textarea').element.value).toBe('正在起草的结论')
  } finally { confirm.mockRestore() }
})

it('cancels a hidden publication and ignores its late response', async () => {
  api.listSchoolObjections.mockResolvedValue(['a', 'b'].map(id => ({
    id, thesis_id: id, student_name: '学生' + id, status: 'RESOLVED', publication_no: 1,
  })))
  let finish!: (value: unknown) => void
  api.getObjectionPublication.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const { wrapper } = await page(ObjectionPage)
  await wrapper.get('[data-objection-publication]').trigger('click')
  await wrapper.get('[data-objection-search]').setValue('学生b')
  expect(api.getObjectionPublication.mock.calls[0]![1].aborted).toBe(true)
  finish({ objection_id: 'a', thesis_id: 'a', publication_no: 1 })
  await flushPromises()
  expect(wrapper.find('[data-source-preview]').exists()).toBe(false)
})

it('hides a redundant time filter for the only paper but keeps the route back to all time', async () => {
  api.listTheses.mockResolvedValue([{ id: 'a', stage: 'COMPLETED', allowed_actions: [], recent_events: [], current_version: { title: '论文甲' } }])
  const { wrapper, router } = await page(StudentPage)
  expect(wrapper.find('[data-time-scope]').exists()).toBe(false)
  expect(api.listTheses).toHaveBeenCalledTimes(1)
  useAuthStore().user = { id:'single', role:'student', displayName:'学生甲' }
  await flushPromises()
  await router.push({query:{thesisId:'a',time_scope:'past_year'}})
  await flushPromises()
  await wrapper.get('[data-time-scope]').setValue('all')
  await flushPromises()
  expect(router.currentRoute.value.query.time_scope).toBe('all')
  expect(wrapper.find('[data-time-scope]').exists()).toBe(false)
})

it('opens the exact paper outside the current time filter without substituting the first row', async () => {
  api.listTheses.mockResolvedValue([{ id: 'b', stage: 'COMPLETED', allowed_actions: [], recent_events: [], current_version: { title: '论文乙' } }])
  api.getThesis.mockResolvedValue({ id: 'a', stage: 'COMPLETED', allowed_actions: [], recent_events: [], current_version: { title: '论文甲' } })
  const { wrapper, router } = await page(StudentPage)
  expect(router.currentRoute.value.query.thesisId).toBe('a')
  expect(wrapper.get('[data-selected-thesis]').attributes('data-selected-thesis')).toBe('a')
  expect(wrapper.get<HTMLSelectElement>('[data-student-result-selector]').element.value).toBe('a')
  expect(wrapper.find('[data-time-scope]').exists()).toBe(true)
  expect(api.getPublishedResult).toHaveBeenCalledTimes(1)
  expect(api.getPublishedResult).toHaveBeenCalledWith('a')
})

it('keeps unsent objection text and the current selection when cancelling a filter, paper or logout change', async () => {
  const { wrapper, router } = await page(StudentPage)
  router.addRoute({ path: '/login', component: { template: '<div/>' } })
  useAuthStore().user = { id:'a', role:'student', displayName:'学生甲' }
  await flushPromises()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  try {
    await wrapper.get('textarea[name=reason]').setValue('请核对评分')
    await wrapper.get('textarea[name=request]').setValue('复核附录')
    await wrapper.get('[data-time-scope]').setValue('past_year')
    await flushPromises()
    expect(wrapper.get<HTMLSelectElement>('[data-time-scope]').element.value).toBe('all')
    await wrapper.get('[data-student-result-selector]').setValue('b')
    await flushPromises()
    await router.replace('/login')
    expect(confirm).toHaveBeenCalledTimes(3)
    expect(router.currentRoute.value.query.thesisId).toBe('a')
    expect(wrapper.get<HTMLSelectElement>('[data-student-result-selector]').element.value).toBe('a')
    expect(wrapper.get<HTMLTextAreaElement>('textarea[name=reason]').element.value).toBe('请核对评分')
    expect(wrapper.get<HTMLTextAreaElement>('textarea[name=request]').element.value).toBe('复核附录')
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false)
    confirm.mockReturnValue(true)
    await wrapper.get('[data-time-scope]').setValue('past_year')
    await flushPromises()
    expect(confirm).toHaveBeenCalledTimes(4)
    expect(wrapper.get<HTMLTextAreaElement>('textarea[name=reason]').element.value).toBe('')
    expect(wrapper.get<HTMLSelectElement>('[data-time-scope]').element.value).toBe('past_year')
    await wrapper.get('textarea[name=request]').setValue('甲的请求')
    useAuthStore().user = { id:'b', role:'student', displayName:'学生乙' }
    await flushPromises()
    expect(wrapper.get<HTMLTextAreaElement>('textarea[name=request]').element.value).toBe('')
    expect(confirm).toHaveBeenCalledTimes(4)
  } finally {
    confirm.mockRestore()
    localStorage.removeItem('time-scope:v1:a:student:platform')
    localStorage.removeItem('time-scope:v1:b:student:platform')
  }
})

it('blocks navigation during objection submission and releases the guard after acknowledgement', async () => {
  let finish!: () => void
  api.getPublishedResult.mockResolvedValue({publication_no:1, thesis_id:'a', total:80, items:[], rule_snapshot:publishedRule, outcome:publishedOutcome})
  api.createObjection.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
  const { wrapper, router } = await page(StudentPage)
  await wrapper.get('textarea[name=reason]').setValue('核实数据')
  await wrapper.get('textarea[name=request]').setValue('核实图表')
  await wrapper.get('[data-objection-form]').trigger('submit')
  await wrapper.get('[data-action=confirm-objection]').trigger('click')
  await router.push('/?thesisId=b')
  expect(router.currentRoute.value.query.thesisId).toBe('a')
  finish()
  await flushPromises()
  await router.push('/?thesisId=b')
  expect(router.currentRoute.value.query.thesisId).toBe('b')
  expect(api.createObjection).toHaveBeenCalledTimes(1)
})

it('drops the previous objection confirmation when navigating between papers', async () => {
  const { wrapper, router } = await page(StudentPage)
  wrapper.getComponent(StudentObjectionForm).vm.$emit('request-submit', { reason: '论文a的理由', request: '复核' })
  await flushPromises()
  expect(wrapper.find('[data-action="confirm-objection"]').exists()).toBe(true)
  await router.push('/?thesisId=b')
  await flushPromises()
  expect(wrapper.find('[data-action="confirm-objection"]').exists()).toBe(false)
  expect(api.createObjection).not.toHaveBeenCalled()
})

it('does not treat a terminated review as completed or fetch a publication for it', async () => {
  api.listTheses.mockResolvedValue([{ id: 'a', stage: 'TERMINATED', allowed_actions: [], recent_events: [], current_version: { title: '已终止' } }])
  const { wrapper } = await page(StudentPage)
  expect(api.getPublishedResult).not.toHaveBeenCalled()
  expect(wrapper.text()).toContain('流程已终止')
  expect(wrapper.text()).not.toContain('等待学校统一发布')
  expect(api.listTheses).toHaveBeenCalledTimes(1)
})

it('sees a new publication and restores the objection action when returning after resolution', async () => {
  api.listTheses.mockResolvedValue(queue.map(row => ({
    id: row.thesis_id, stage: row.thesis_id === 'a' ? 'COMPLETED' : 'UNDER_REVIEW',
    allowed_actions: [], recent_events: [], current_version: { title: row.title },
  })))
  const objection = { id: 'case', thesis_id: 'a', reason: '核对数据', created_at: '2026-09-21T12:00:00Z' }
  api.listMyObjections.mockResolvedValueOnce([{ ...objection, status: 'PROCESSING' }])
  const { wrapper } = await page(StudentPage)
  expect(wrapper.find('[data-objection-form]').exists()).toBe(false)
  expect(api.getThesis).not.toHaveBeenCalled()
  await wrapper.get('[data-student-result-selector]').setValue('b')
  await flushPromises()
  api.listMyObjections.mockResolvedValueOnce([{ ...objection, status: 'RESOLVED', conclusion: '已复核' }])
  await wrapper.get('[data-student-result-selector]').setValue('a')
  await flushPromises()
  expect(wrapper.get('[data-objection-status]').text()).toContain('已复核')
  expect(wrapper.find('[data-objection-form]').exists()).toBe(true)
  expect(wrapper.get('[data-jump-objection]').text()).toContain('提出异议')
  expect(api.getPublishedResult.mock.calls).toEqual([['a'], ['b'], ['a']])
  expect(api.listTheses).toHaveBeenCalledOnce()
  expect(api.getThesis.mock.calls).toEqual([['b'], ['a']])
})

it('shows current objection time', async () => {
  api.getPublishedResult.mockResolvedValueOnce({ publication_no: 2, thesis_id: 'a', total: 80, items: [], rule_snapshot: publishedRule, outcome: publishedOutcome })
  api.listMyObjections.mockResolvedValueOnce([
    { id: 'open', publication_no: 1, status: 'SUBMITTED', reason: '当前异议', created_at: '2026-09-21T12:00:00Z' },
    { id: 'old', status: 'RESOLVED', reason: '此前异议', conclusion: '学校此前答复', created_at: '2026-09-19T12:00:00Z' },
  ])
  const { wrapper, router } = await page(StudentPage)
  const submitted = wrapper.get('[data-objection-status] time')
  expect(submitted.attributes('datetime')).toBe('2026-09-21T12:00:00Z')
  expect(submitted.text()).toContain('20:00')
  expect(wrapper.get('[data-objection-status]').text()).toContain('针对第 1 版')
  expect(wrapper.get('[data-objection-status]').text()).toContain('当前结果为第 2 版')
  expect(wrapper.get('details[data-history]').text()).toContain('未记录版次')
  expect(wrapper.get('details[data-history]').text()).toContain('学校此前答复')
  expect(wrapper.findComponent(StudentObjectionForm).exists()).toBe(false)
  await router.push('/?thesisId=b')
  await flushPromises()
  expect(wrapper.text()).not.toContain('学校此前答复')
})
it('does not hide objection failures as unpublished results', async () => {
  api.listMyObjections.mockRejectedValue(new Error('异议加载失败'))
  const { wrapper } = await page(StudentPage)
  expect(wrapper.get('[role="alert"]').text()).toContain('异议加载失败')
  expect(wrapper.text()).not.toContain('结果尚未发布')
})
it('treats only result 404 as unpublished', async () => {
  api.getPublishedResult.mockRejectedValue({ isAxiosError: true, response: { status: 404 } })
  const { wrapper } = await page(StudentPage)
  expect(wrapper.text()).toContain('结果尚未发布')
  expect(api.listMyObjections).not.toHaveBeenCalled()
})
it('ignores late result responses after changing paper', async () => {
  const { wrapper, router } = await page(StudentPage)
  let resolveOld!: (value: unknown) => void
  api.getPublishedResult.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve }))
  await router.push('/?thesisId=b')
  await flushPromises()
  await router.push('/?thesisId=a')
  await flushPromises()
  resolveOld({ thesis_id: 'b', total: 1, items: [], rule_snapshot: publishedRule, outcome: publishedOutcome })
  await flushPromises()
  expect(wrapper.get('select:not([data-time-scope])').element.value).toBe('a')
  expect(wrapper.text()).toContain('80.0')
})
it('ignores late candidate responses from the previous paper', async () => {
  const { wrapper } = await page(DispatchPage)
  let resolveOld!: (value: unknown) => void
  api.dispatchCandidates.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve }))
  await wrapper.get('[data-thesis-id="b"]').trigger('click')
  api.dispatchCandidates.mockResolvedValueOnce([{ ...candidate, expert_id: 'current' }])
  await wrapper.get('[data-thesis-id="a"]').trigger('click')
  await flushPromises()
  resolveOld([{ ...candidate, expert_id: 'stale' }])
  await flushPromises()
  expect(wrapper.getComponent(Candidates).props('rows').map(row => row.id)).toEqual(['current'])
})
it('clears candidates and disables assignment when their request fails', async () => {
  const { wrapper } = await page(DispatchPage)
  wrapper.getComponent(Candidates).vm.$emit('update:modelValue', ['e'])
  api.dispatchCandidates.mockRejectedValueOnce(new Error('候选加载失败'))
  await wrapper.get('[data-thesis-id="b"]').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('候选加载失败')
  expect(wrapper.getComponent(Candidates).props('rows')).toEqual([])
  expect(wrapper.get('[data-action="assign-experts"]').attributes('disabled')).toBeDefined()
})

it('distinguishes the filtered papers from the global approval count and opens the exact task', async () => {
  api.dispatchQueue.mockImplementation(async (_, __, ___, count) => {
    count?.(3)
    return [
      { ...queue[0], needs_reassignment: true },
      { ...queue[1], pending_extension: true, allowed_actions: ['REASSIGN_EXPERT'], reassignable_task: { id: 'task-b' } },
      { ...queue[1], thesis_id: 'c', title: '已逾期邀请', tasks: [{ status: 'INVITED', deadline: { overdue: true } }] },
    ]
  })
  const { wrapper } = await page(DispatchPage)
  const filter = wrapper.get('select[aria-label="跟进情况"]')
  const toggle = wrapper.get('[data-filter-toggle]')
  await toggle.trigger('click')
  await filter.setValue('reassign')
  expect(wrapper.findAll('tbody [data-thesis-id]').map(b => b.attributes('data-thesis-id'))).toEqual(['a'])
  await filter.setValue('overdue')
  expect(wrapper.get('tbody').text()).toContain('已逾期邀请')
  expect(wrapper.findComponent(Candidates).exists()).toBe(false)
  await filter.setValue('extension')
  await toggle.trigger('click')
  expect(toggle.attributes('aria-expanded')).toBe('false')
  expect(wrapper.get('[data-filter-summary]').text()).toContain('延期待审')
  expect(wrapper.get('tbody').text()).toContain('论文b')
  expect(wrapper.get('[data-extension-toggle]').text()).toContain('3')
  await wrapper.get('[data-review-extension]').trigger('click')
  expect(wrapper.get('[data-extension-panel]').text()).toBe('task-b')
})
it('reassigns a selected active task to another expert after confirmation', async () => {
  api.dispatchQueue.mockResolvedValue([{ ...queue[0], pending_extension: true, allowed_actions: ['REASSIGN_EXPERT'], reassignable_task: { id: 'old-task', expert_id: 'old-expert' } }])
  const { wrapper } = await page(DispatchPage)
  await wrapper.get('[data-thesis-id="a"]').trigger('click')
  await flushPromises()
  wrapper.getComponent(Candidates).vm.$emit('update:modelValue', ['e'])
  await flushPromises()
  await wrapper.get('[data-action="reassign-selected"]').trigger('click')
  expect(wrapper.get('[role="dialog"]').text()).toContain('延期申请将失效')
  expect(wrapper.text()).not.toContain('300.00')
  expect(api.reassignExpert).not.toHaveBeenCalled()
  await wrapper.get('[data-action="confirm-reassign"]').trigger('click')
  await flushPromises()
  expect(api.reassignExpert).toHaveBeenCalledWith('old-task', 'e', expect.anything(), candidate.candidate_version)
})
it('requires a reason and explicit confirmation before terminating a school paper', async () => {
  const paper = { id: 'a', stage: 'UNDER_REVIEW', version: 4, allowed_actions: ['TERMINATE'], recent_events: [], current_version: { title: '论文a', files: [] }, anonymization: { auto_conclusion: null, manual_conclusion: null, findings: [], source_metadata: null, stale: true } }
  api.listSchoolTheses.mockResolvedValue([paper])
  api.getSchoolThesis.mockResolvedValue(paper)
  api.terminateThesis.mockResolvedValue({ stage: 'TERMINATED' })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const { wrapper } = await page(PreparationPage)
  wrapper.getComponent(SchoolTable).vm.$emit('select', 'a')
  await flushPromises()
  expect(wrapper.get('[data-action="terminate-thesis"]').attributes('disabled')).toBeDefined()
  await wrapper.get('textarea').setValue('学校终止送审')
  await wrapper.get('[data-action="terminate-thesis"]').trigger('click')
  expect(api.terminateThesis).not.toHaveBeenCalled()
  confirm.mockReturnValue(true)
  await wrapper.get('[data-action="terminate-thesis"]').trigger('click')
  await flushPromises()
  expect(api.terminateThesis).toHaveBeenCalledWith('a', { version: 4, reason: '学校终止送审' }, expect.anything())
  confirm.mockRestore()
})

it('requires a new decision when a publication changes and retains the student text only on that paper', async () => {
  const publication = (publication_no: number) => ({
    publication_no, thesis_id: 'a', total: 80, items: [], rule_snapshot: publishedRule, outcome: publishedOutcome,
  })
  api.getPublishedResult.mockResolvedValueOnce(publication(1)).mockResolvedValueOnce(publication(2))
  api.createObjection.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409, data: { code: 'VERSION_CONFLICT' } } })
  const { wrapper, router } = await page(StudentPage)
  await wrapper.get('textarea[name="reason"]').setValue('对比实验有待核实')
  await wrapper.get('textarea[name="request"]').setValue('请核实图表')
  await wrapper.get('[data-objection-form]').trigger('submit')
  expect(wrapper.get('[role="dialog"]').text()).toContain('第 1 版')
  expect(wrapper.get('[data-objection-form] h2').text()).toContain('针对第 1 版')
  await wrapper.get('[data-action="confirm-objection"]').trigger('click')
  await flushPromises()
  expect(api.createObjection).toHaveBeenCalledWith('a', {
    reason: '对比实验有待核实', request: '请核实图表', expected_publication_no: 1,
  }, expect.objectContaining({ idempotencyKey: expect.any(String) }))
  expect(wrapper.text()).toContain('已更新')
  expect(wrapper.get<HTMLTextAreaElement>('textarea[name="reason"]').element.value).toBe('对比实验有待核实')
  expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  await wrapper.get('[data-objection-form]').trigger('submit')
  expect(wrapper.get('[role="dialog"]').text()).toContain('第 2 版')
  expect(wrapper.get('[data-objection-form] h2').text()).toContain('针对第 2 版')
  const discard = vi.spyOn(window,'confirm').mockReturnValueOnce(true)
  await router.push('/?thesisId=b')
  expect(discard).toHaveBeenCalledOnce()
  discard.mockRestore()
  await flushPromises()
  expect(wrapper.get<HTMLTextAreaElement>('textarea[name="reason"]').element.value).toBe('')
  expect(api.createObjection).toHaveBeenCalledTimes(1)
})

it('keeps an acknowledged objection visible when refreshing fails and retries only the read', async () => {
  api.getPublishedResult.mockResolvedValue({ publication_no: 2, thesis_id: 'a', total: 80, items: [], rule_snapshot: publishedRule, outcome: publishedOutcome })
  const { wrapper } = await page(StudentPage)
  const submitted = { id: 'open', thesis_id: 'a', publication_no: 2, status: 'SUBMITTED', created_at: '2026-09-21T12:00:00Z', reason: '数据' }
  api.createObjection.mockResolvedValue(submitted)
  api.listMyObjections.mockRejectedValueOnce(new Error('异议刷新失败')).mockResolvedValue([submitted])
  wrapper.getComponent(StudentObjectionForm).vm.$emit('request-submit', { reason: '数据', request: '核对' })
  await flushPromises()
  await wrapper.get('[data-action=confirm-objection]').trigger('click')
  await flushPromises()
  expect(wrapper.get('[data-kind=success]').text()).toContain('异议已提交')
  expect(wrapper.get('[role=alert]').text()).toContain('异议刷新失败')
  await wrapper.get('[data-action=reload-results]').trigger('click')
  await flushPromises()
  expect(api.createObjection).toHaveBeenCalledTimes(1)
  expect(api.listTheses).toHaveBeenCalledTimes(1)
  expect(wrapper.get('[data-objection-status]').text()).toContain('针对第 2 版')
  expect(wrapper.find('[role=alert]').exists()).toBe(false)
})

it('reuses the original objection key after an uncertain network outcome', async () => {
  api.getPublishedResult.mockResolvedValue({ publication_no: 2, thesis_id: 'a', total: 80, items: [], rule_snapshot: publishedRule, outcome: publishedOutcome })
  api.createObjection.mockRejectedValueOnce(new Error('连接中断'))
  const { wrapper } = await page(StudentPage)
  for (let attempt = 0; attempt < 2; attempt++) {
    wrapper.getComponent(StudentObjectionForm).vm.$emit('request-submit', { reason: '数据', request: '核对' })
    await flushPromises()
    await wrapper.get('[data-action="confirm-objection"]').trigger('click')
    await flushPromises()
  }
  expect(api.createObjection.mock.calls[0]![2].idempotencyKey).toBe(api.createObjection.mock.calls[1]![2].idempotencyKey)
})

it('retains a version-conflict draft when loading the corrected publication needs a retry', async () => {
  const result = { thesis_id:'a', total:80, items:[], rule_snapshot:publishedRule, outcome:publishedOutcome }
  api.getPublishedResult.mockResolvedValueOnce({ ...result, publication_no:1 })
    .mockRejectedValueOnce(new Error('网络中断')).mockResolvedValueOnce({ ...result, publication_no:2 })
  api.createObjection.mockRejectedValueOnce({ isAxiosError:true, response:{ status:409, data:{code:'VERSION_CONFLICT'} } })
  const { wrapper } = await page(StudentPage)
  wrapper.getComponent(StudentObjectionForm).vm.$emit('request-submit', { reason:'附录核对', request:'请确认' })
  await flushPromises()
  await wrapper.get('[data-action=confirm-objection]').trigger('click')
  await flushPromises()
  await wrapper.get('[data-action=reload-results]').trigger('click')
  await flushPromises()
  expect(wrapper.get<HTMLTextAreaElement>('textarea[name=reason]').element.value).toBe('附录核对')
  expect(wrapper.text()).toContain('核对新版')
  expect(api.createObjection).toHaveBeenCalledTimes(1)
})

it('filters objections while rejecting ambiguous closeout links and preserving the right reply', async () => {
  api.listSchoolObjections.mockResolvedValue(['a','b'].map(id=>({id,thesis_id:id,student_name:'学生'+id,thesis_title:'论文'+id,status:'PROCESSING',reason:'核对'})))
  const {wrapper:w,router}=await page(ObjectionPage)
  await w.get('[data-objection-search]').setValue('学生b')
  expect(w.findAll('article')).toHaveLength(1)
  await w.get('article button').trigger('click')
  await w.get('textarea').setValue('答复乙')
  await router.push('/?objection=a&objection=b')
  expect(w.find('article').exists()).toBe(false)
  expect(w.text()).toContain('链接无效')
  await router.push('/?objection=a')
  expect(w.get('article').text()).toContain('论文a')
  expect(w.find('textarea').exists()).toBe(false)
  await router.push('/?objection=b')
  expect(w.get('textarea').element.value).toBe('答复乙')
})

it('clears hidden selections and retries candidates only for the visible paper', async () => {
  const { wrapper } = await page(DispatchPage)
  wrapper.getComponent(Candidates).vm.$emit('update:modelValue', ['e'])
  await wrapper.get('input[type="search"]').setValue('论文b')
  expect(wrapper.find('[data-thesis-id="a"]').exists()).toBe(false)
  expect(wrapper.findComponent(Candidates).exists()).toBe(false)
  expect(wrapper.find('[data-action="assign-experts"]').exists()).toBe(false)
  api.dispatchCandidates.mockRejectedValueOnce(new Error('暂时不可用'))
  await wrapper.get('[data-thesis-id="b"]').trigger('click')
  await flushPromises()
  await wrapper.get('[data-retry-candidates]').trigger('click')
  await flushPromises()
  expect(api.dispatchCandidates).toHaveBeenLastCalledWith('b')
  expect(wrapper.get('[data-action="assign-experts"]').attributes('disabled')).toBeDefined()
  wrapper.getComponent(Candidates).vm.$emit('update:modelValue', ['e'])
  await flushPromises()
  await wrapper.get('[data-action="assign-experts"]').trigger('click')
  expect(wrapper.get('[role="dialog"]').text()).toContain('论文b')
  expect(wrapper.get('[role="dialog"]').text()).not.toContain('费用')
  await wrapper.get('input[type="search"]').setValue('论文a')
  expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  expect(api.assignExpert).not.toHaveBeenCalled()
})

it('jumps from the published result to the permitted objection action without posting', async () => {
  const { wrapper } = await page(StudentPage)
  const focus = vi.spyOn(wrapper.get('[data-objection-form] textarea').element, 'focus')
  await wrapper.get('[data-jump-objection]').trigger('click')
  expect(focus).toHaveBeenCalled()
  expect(api.createObjection).not.toHaveBeenCalled()
})

it('keeps the school reply reachable when another objection is allowed', async () => {
  api.listMyObjections.mockResolvedValue([{ id:'done', status:'RESOLVED', reason:'核对附录', conclusion:'已核对数据', created_at:'2026-09-21T12:00:00Z' }])
  const { wrapper } = await page(StudentPage)
  const focus = vi.spyOn(wrapper.get('[data-objection-status]').element, 'focus')
  await wrapper.get('[data-jump-reply]').trigger('click')
  expect(focus).toHaveBeenCalled()
  expect(wrapper.get('[data-jump-objection]').text()).toContain('提出异议')
  expect(api.createObjection).not.toHaveBeenCalled()
})

it('acknowledges assignment before refreshing the queue and keeps success if the read fails', async () => {
  const { wrapper } = await page(DispatchPage)
  wrapper.getComponent(Candidates).vm.$emit('update:modelValue', ['e'])
  await flushPromises()
  await wrapper.get('[data-action="assign-experts"]').trigger('click')
  let fail!: (error: Error) => void
  api.dispatchQueue.mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
  await wrapper.get('[data-action="confirm-assign"]').trigger('click')
  await flushPromises()
  const dialogStillOpen = wrapper.find('[role="dialog"]').exists()
  const beforeRefresh = wrapper.text()
  fail(new Error('列表读取失败'))
  await flushPromises()
  expect(dialogStillOpen).toBe(false)
  expect(beforeRefresh).toContain('已生成 1 个评审任务')
  expect(wrapper.text()).toContain('已生成 1 个评审任务')
  expect(wrapper.text()).toContain('列表读取失败')
  expect(api.assignExpert).toHaveBeenCalledTimes(1)
})
