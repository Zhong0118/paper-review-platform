import { createPinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SupervisorResultPage from '../pages/SupervisorResultPage.vue'
import ResultProcessingPage from '../pages/ResultProcessingPage.vue'
import StudentResultPage from '../pages/StudentResultPage.vue'
import ResultSummaryPanel from '../components/ResultSummaryPanel.vue'
import PortalLayout from '@/layouts/PortalLayout.vue'

const api = vi.hoisted(() => ({
  listSupervisedPublishedTheses: vi.fn(), getPublishedResult: vi.fn(), listTheses: vi.fn(),
  listCorrections: vi.fn(), correctionCommand: vi.fn(), listSchoolResultQueue: vi.fn(), getSchoolResults: vi.fn(), publishThesis: vi.fn(), listSchoolTheses: vi.fn(), listMyObjections: vi.fn(),
}))
vi.mock('@/api/corrections', () => api)
vi.mock('@/api/results', () => api)
vi.mock('@/api/theses', () => api)
vi.mock('@/api/schoolReview', () => api)
vi.mock('@/api/objections', () => api)
enableAutoUnmount(afterEach)

const item = { alias: 'E-001', total: 69, scores: {}, recommendation: '不通过', overall_comment: '需要重做实验', issues: '实验不充分' }
const checked = { ...item, check_summary: { codes:[], counts:{}, rule_version:'v3', confirmed_at:'2026-12-28T02:00:00Z' } }
const outcome = { code: 'REVISION_REQUIRED', label: '修改后通过' }
const rule_snapshot = { version: 'pilot-single-v1', required_experts: 1, mode: 'sum_dimensions', dimensions: [], bands: [] }
const published = { publication_no: 2, published_at: '2026-10-20T04:15:00Z', thesis_id: 'a', total: 69, items: [item], outcome, rule_snapshot }
const schoolResult = { thesis_id: 'a', version: 7, stage: 'RESULT_PROCESSING', summary_total: 69, published: false, items: [item], outcome, rule_snapshot }
const choices = [{ id: 'a', title: '论文甲', student_name: '学生甲' }, { id: 'b', title: '论文乙', student_name: '学生乙' }]
const schoolQueue = choices.map(row => ({
  id: row.id, stage: 'RESULT_PROCESSING', version: 7,
  allowed_actions: ['PUBLISH_RESULT'], current_version: { title: row.title },
}))

// jsdom does not implement the native modal methods.
HTMLDialogElement.prototype.showModal = function () { this.open = true }
HTMLDialogElement.prototype.close = function () { this.open = false }

beforeEach(() => {
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.resetAllMocks()
  api.listTheses.mockResolvedValue([{ id: 'a', stage: 'COMPLETED', allowed_actions: [], recent_events: [], current_version: { title: '论文甲' } }])
  api.listMyObjections.mockResolvedValue([])
  api.listSupervisedPublishedTheses.mockResolvedValue(choices)
  api.getPublishedResult.mockResolvedValue(published)
  api.listCorrections.mockResolvedValue([])
  api.listSchoolResultQueue.mockResolvedValue(schoolQueue)
  api.getSchoolResults.mockResolvedValue(schoolResult)
})
afterEach(() => vi.unstubAllEnvs())

async function page(component = SupervisorResultPage, path = '/') {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component }, { path: '/school/results', component: ResultProcessingPage }] })
  await router.push(path)
  const wrapper = mount(component, { global: {
    plugins: [createPinia(), router],
    stubs: { PortalLayout: { props: ['contextLabel', 'userName'], template: '<div><slot/><slot name="modal"/></div>' } },
  } })
  await flushPromises()
  return wrapper
}

describe('real result pages', () => {
  it.each([
    [StudentResultPage, '学生端 · 本校'],
    [SupervisorResultPage, '导师端 · 本校'],
    [ResultProcessingPage, '学校端 · 本校'],
  ])('uses the current tenant in %s instead of a demo school', async (component, expected) => {
    const wrapper = await page(component)
    expect(wrapper.getComponent(PortalLayout).props('contextLabel')).toBe(expected)
  })
  it('shows the same published score band to the student', async () => {
    const wrapper = await page(StudentResultPage)
    expect(wrapper.get('[data-outcome]').text()).toContain('修改后通过')
    expect(wrapper.get('[data-outcome]').text()).toContain('pilot-single-v1')
    expect(wrapper.text()).toContain('69.0')
    expect(wrapper.get('[data-outcome]').text()).toContain('线下')
    expect(wrapper.find('details[data-published-progress]').exists()).toBe(true)
    expect(wrapper.find('[data-student-result-selector]').exists()).toBe(false)
    expect(wrapper.get('[data-result-row]').text()).not.toContain('不通过')
    expect(wrapper.get('[data-result-total]').text()).toContain('69.0')
    expect(wrapper.text()).not.toContain('提交时间')
    expect(wrapper.text()).toContain('第 2 版')
    expect(wrapper.text()).toContain('12:15')
    expect(wrapper.text()).toContain('专家建议')
  })
  it.each([SupervisorResultPage, ResultProcessingPage])('shows the server score band separately from recommendation', async (component) => {
    const wrapper = await page(component)
    expect(wrapper.get('[data-outcome]').text()).toContain('修改后通过')
    expect(wrapper.get('[data-outcome]').text()).toContain('pilot-single-v1')
    expect(wrapper.getComponent(ResultSummaryPanel).props('conclusion')).toBe('不通过')
    expect(wrapper.get('[data-outcome]').text()).toContain('不代表平台已验收修改稿')
    expect(wrapper.get('[data-outcome]').text()).toContain(component === ResultProcessingPage ? '告知学生' : '指导学生')
  })
  it('uses the supervisor endpoint and faithfully shows the selected result', async () => {
    const wrapper = await page()
    expect(api.listSupervisedPublishedTheses).toHaveBeenCalledOnce()
    expect(api.listTheses).not.toHaveBeenCalled()
    expect(wrapper.get('select:not([data-time-scope])').text()).toContain('学生甲')
    expect(wrapper.getComponent(ResultSummaryPanel).props()).toMatchObject({ average: 69, conclusion: '不通过' })
    expect(wrapper.text()).not.toContain('建议通过')
  })

  it.each([StudentResultPage, SupervisorResultPage])('keeps the effective edition and distinguishes a zero score from an absent score', async component => {
    api.getPublishedResult.mockResolvedValue({
      ...published, correction_pending: true,
      items: [{ ...item, scores: { methodology: 0, innovation: 15 } }],
      rule_snapshot: { ...rule_snapshot, dimensions: [
        { key: 'methodology', label: '研究设计', max_score: 19 },
        { key: 'writingStandards', label: '写作规范', max_score: 11 },
        { key: 'innovation', label: '创新程度', max_score: 25 },
      ] },
    })
    const wrapper = await page(component)
    expect(wrapper.get('[data-outcome]').text()).toContain('更正处理中，第 2 版仍有效')
    const scores = wrapper.findAll('[data-score-dimension]')
    expect(scores.map(row => row.get('strong').text())).toEqual(['0.0', '未收录', '15.0'])
    expect(scores[0]!.text()).toContain('研究设计')
    expect(scores[0]!.text()).toContain('/ 19')
    if (component === SupervisorResultPage) {
      expect(wrapper.find('[data-jump-objection]').exists()).toBe(false)
      expect(api.listMyObjections).not.toHaveBeenCalled()
    }
  })

  it('identifies an earlier reply separately from a new objection against the effective edition', async () => {
    api.listTheses.mockResolvedValue([{ id: 'a', stage: 'COMPLETED', allowed_actions: ['SUBMIT_OBJECTION'], recent_events: [], current_version: { title: '论文甲' } }])
    api.listMyObjections.mockResolvedValue([{ id: 'past', thesis_id: 'a', status: 'RESOLVED', publication_no: 1,
      reason: '旧结果待核对', request: '', conclusion: '已核对', created_at: '2026-10-18T08:30:00Z' }])
    const wrapper = await page(StudentResultPage)
    expect(wrapper.get('[data-outcome] [data-jump-reply]').text()).toContain('第 1 版')
    expect(wrapper.get('[data-outcome] [data-jump-objection]').text()).toContain('第 2 版')
  })

  it.each([SupervisorResultPage, ResultProcessingPage])('never invents a passing recommendation for empty input', async (component) => {
    api.getPublishedResult.mockResolvedValue({ ...published, items: [{ ...item, recommendation: '' }] })
    api.getSchoolResults.mockResolvedValue({ ...schoolResult, items: [{ ...item, recommendation: '' }] })
    const wrapper = await page(component)
    expect(wrapper.getComponent(ResultSummaryPanel).props('conclusion')).toBe('未填写评审建议')
    expect(wrapper.text()).not.toContain('建议通过')
  })

  it('keeps the selected supervised paper when refreshing the list', async () => {
    const wrapper = await page()
    api.getPublishedResult.mockResolvedValue({ ...published, thesis_id:'b' })
    await wrapper.get('[data-supervised="b"]').trigger('click')
    await flushPromises()
    await wrapper.get('[aria-label="刷新学生结果"]').trigger('click')
    await flushPromises()
    expect(api.listSupervisedPublishedTheses).toHaveBeenCalledTimes(2)
    expect(api.getPublishedResult).toHaveBeenLastCalledWith('b')
    expect(wrapper.get('[data-supervised="b"]').attributes('aria-pressed')).toBe('true')
  })

  it('rejects a publication from another supervised paper', async () => {
    api.getPublishedResult.mockResolvedValue({ ...published, thesis_id: 'b' })
    const wrapper = await page()
    expect(wrapper.get('[role="alert"]').text()).toContain('不匹配')
    expect(wrapper.findComponent(ResultSummaryPanel).exists()).toBe(false)
  })

  it('separates supervisor list errors from an empty result and can retry', async () => {
    api.listSupervisedPublishedTheses.mockRejectedValueOnce(new Error('权限已失效'))
    const wrapper = await page()
    expect(wrapper.get('[role="alert"]').text()).toContain('权限已失效')
    expect(wrapper.text()).not.toContain('结果尚未发布')
    await wrapper.get('[data-action="retry-results"]').trigger('click')
    await flushPromises()
    expect(wrapper.getComponent(ResultSummaryPanel).props('conclusion')).toBe('不通过')
  })

  it('shows a genuine empty supervisor list without a fabricated score', async () => {
    api.listSupervisedPublishedTheses.mockResolvedValue([])
    const wrapper = await page()
    expect(wrapper.text()).toContain('暂无已发布结果')
    expect(wrapper.findComponent(ResultSummaryPanel).exists()).toBe(false)
    expect(api.getPublishedResult).not.toHaveBeenCalled()
  })

  it('clears old supervisor results when another result fails to load', async () => {
    const wrapper = await page()
    api.getPublishedResult.mockRejectedValueOnce(new Error('资源不存在或不可见'))
    await wrapper.get('select:not([data-time-scope])').setValue('b')
    await flushPromises()
    expect(wrapper.findComponent(ResultSummaryPanel).exists()).toBe(false)
    expect(wrapper.get('[role="alert"]').text()).toContain('资源不存在或不可见')
  })

  it.each([SupervisorResultPage, ResultProcessingPage])('ignores an old response after a new selection', async (component) => {
    const wrapper = await page(component)
    const getter = component === SupervisorResultPage ? api.getPublishedResult : api.getSchoolResults
    let resolveOld!: (value: typeof published & Partial<typeof schoolResult>) => void
    getter.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve }))
    await wrapper.get('select:not([data-time-scope])').setValue('b')
    getter.mockResolvedValueOnce(component === SupervisorResultPage ? published : schoolResult)
    await wrapper.get('select:not([data-time-scope])').setValue('a')
    await flushPromises()
    resolveOld({ ...published, ...schoolResult, thesis_id: 'b', items: [{ ...item, recommendation: '旧请求建议通过' }] })
    await flushPromises()
    expect(wrapper.getComponent(ResultSummaryPanel).props('conclusion')).toBe('不通过')
    expect((wrapper.get('select:not([data-time-scope])').element as HTMLSelectElement).value).toBe('a')
  })

  it.each([[StudentResultPage, '/?thesisId=a&thesisId=b'], [ResultProcessingPage, '/?thesis=a&thesis=b'], [ResultProcessingPage, '/?thesis=']] as const)(
    'does not silently choose a paper for ambiguous links', async (component, path) => {
      const wrapper = await page(component, path)
      expect(wrapper.get('[role="alert"]').text()).toContain('论文链接')
      expect(api.getSchoolResults).not.toHaveBeenCalled()
      expect(api.getPublishedResult).not.toHaveBeenCalled()
    })
  it('uses the limited queue and never substitutes another thesis for a missing target', async () => {
    api.listSchoolResultQueue.mockResolvedValue([schoolQueue[1]])
    const wrapper = await page(ResultProcessingPage, '/?thesis=a')
    expect(api.listSchoolResultQueue).toHaveBeenCalledWith('a')
    expect(api.listSchoolTheses).not.toHaveBeenCalled()
    expect(api.getSchoolResults).not.toHaveBeenCalled()
    expect(wrapper.get('[role="alert"]').text()).toContain('当前论文')
  })

  it('refuses publication when a response belongs to another paper', async () => {
    api.listSchoolResultQueue.mockResolvedValue([schoolQueue[0]])
    api.getSchoolResults.mockResolvedValue({ ...schoolResult, thesis_id: 'b' })
    const wrapper = await page(ResultProcessingPage, '/?thesis=a')
    expect(wrapper.get('[role="alert"]').text()).toContain('不匹配')
    expect(wrapper.get('[data-action="publish-results"]').attributes('disabled')).toBeDefined()
  })

  it('filters the school table and clears a stale detail without reading other papers', async () => {
    api.listSchoolResultQueue.mockResolvedValue(schoolQueue.map((row,i) => ({...row,
      review_batch:{id:'batch'+i,name:i?'秋季':'春季'},current_version:{...row.current_version,discipline_name:i?'计算机':'哲学'}})))
    const w = await page(ResultProcessingPage)
    expect(w.findAll('[data-result-id]')).toHaveLength(2)
    await w.get('input[type=search]').setValue('计算机')
    expect(w.find('[data-result-id="a"]').exists()).toBe(false)
    expect(w.find('.selected').exists()).toBe(false)
    expect(w.find('[data-action=publish-results]').exists()).toBe(false)
    expect(api.getSchoolResults).toHaveBeenCalledTimes(1)
    api.getSchoolResults.mockResolvedValue({...schoolResult,thesis_id:'b'})
    await w.get('[data-result-id="b"] button').trigger('click')
    await flushPromises()
    expect(w.get('h2.selected').text()).toBe('论文乙')
    expect(api.listSchoolResultQueue).toHaveBeenCalledTimes(1)
  })

  it('drills into the current scope by quality without loading every detail or publishing the old selection', async () => {
    api.listSchoolResultQueue.mockResolvedValue(schoolQueue.map((row, i) => ({
      ...row, review_batch:{id:'batch'+i,name:i?'秋季':'春季',code:String(i)},
      quality: i ? {total:0, outcome:'FAIL', check_codes:['SHORT_ISSUES','EXPLICIT_CONCLUSION_CONFLICT']}
        : {total:69, outcome:'REVISION_REQUIRED', check_codes:[]},
    })))
    api.getSchoolResults.mockResolvedValue({ ...schoolResult, items:[checked] })
    const w = await page(ResultProcessingPage)
    expect(w.get('[data-quality-average]').text()).toContain('34.5')
    expect(w.get('[data-result-id=b] [data-column-cell=quality]').text()).toContain('结论不一致')
    await w.get('[data-quality-toggle]').trigger('click')
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    try {
      await w.get('[data-quality=conflict]').trigger('click')
      await flushPromises()
      expect(w.get('[data-quality-toggle]').attributes('aria-expanded')).toBe('false')
      expect(w.get('[aria-label="选择论文"]').findAll('option')).toHaveLength(2)
      expect(w.get('[data-clear-quality]').exists()).toBe(true)
    } finally { vi.unstubAllGlobals() }
    expect(w.findAll('[data-result-id]')).toHaveLength(1)
    expect(w.find('[data-action=publish-results]').exists()).toBe(false)
    expect(api.getSchoolResults).toHaveBeenCalledTimes(1)
    await w.get('[aria-label="送审批次"]').setValue('batch0')
    expect(w.find('[data-result-id]').exists()).toBe(false)
    expect(w.get('[data-quality-average]').text()).toContain('69.0')
    await w.get('[data-clear-quality]').trigger('click')
    expect(w.get('[data-result-id=a]').text()).toContain('无提示')
    expect(w.find('[data-result-id=b]').exists()).toBe(false)
    expect(api.listSchoolResultQueue).toHaveBeenCalledTimes(1)
  })

  it('shows the effective check before publishing and keeps the warning in the confirmation', async () => {
    api.getSchoolResults.mockResolvedValue({ ...schoolResult, items:[{ ...item, check_summary:{
      ...checked.check_summary, codes:['SHORT_ISSUES'], counts:{SHORT_ISSUES:2},
    } }] })
    const w = await page(ResultProcessingPage)
    expect(w.get('.paper').text()).toContain('主要问题偏短 2 处')
    await w.get('[data-action=publish-results]').trigger('click')
    expect(w.get('[role=dialog][open]').text()).toContain('主要问题偏短 2 处')
    expect(api.publishThesis).not.toHaveBeenCalled()
  })

  it('removes a changed result from the quality filter when its newer detail no longer matches', async () => {
    api.listSchoolResultQueue.mockResolvedValue(schoolQueue.map((row, i) => ({
      ...row, quality: { total:69, outcome:'REVISION_REQUIRED', check_codes:i ? ['SHORT_ISSUES'] : [] },
    })))
    api.getSchoolResults.mockResolvedValue({ ...schoolResult, items:[checked] })
    const w = await page(ResultProcessingPage)
    await w.get('[data-quality=flagged]').trigger('click')
    api.getSchoolResults.mockResolvedValue({ ...schoolResult, thesis_id:'b', summary_total:81,
      outcome:{code:'PASS', label:'通过'},items:[{ ...checked, total:81 }] })
    await w.get('[data-result-id=b] button').trigger('click')
    await flushPromises()
    expect(w.get('[data-quality-average]').text()).toContain('75.0')
    expect(w.find('[data-result-id=b]').exists()).toBe(false)
    expect(w.find('[data-action=publish-results]').exists()).toBe(false)
    expect(w.text()).toContain('已不符合当前筛选')
  })

  it('keeps the selected result while changing columns and restores older work on request', async () => {
    const w = await page(ResultProcessingPage)
    const { useAuthStore } = await import('@/stores/auth')
    useAuthStore().user = { id: 'reviewer', role: 'school_reviewer', displayName: '审核员', tenantId: 'school-a' }
    await flushPromises()
    await w.get('[data-column-settings]').trigger('click')
    await w.get('[data-column-toggle=batch]').setValue(false)
    await w.get('[data-column-option=stage]').trigger('keydown.up')
    await w.get('[data-column-panel]').trigger('keydown.esc')
    const current = w.get('[data-result-id=a]')
    expect(current.findAll('td')[1]!.text()).toBe('待发布')
    expect(current.get('[aria-pressed=true]').text()).toBe('论文甲')
    expect(current.get('td:last-child button').text()).toBe('核对')
    api.listSchoolResultQueue.mockImplementationOnce(async (_, scope, report) => {
      report({ scope, earlierPending: 1, from: '2025-10-26T04:00:00Z', asOf: '2026-10-26T04:00:00Z' })
      return []
    })
    await w.get('[data-time-scope]').setValue('past_year'); await flushPromises()
    await w.get('.earlier-papers button').trigger('click'); await flushPromises()
    expect(api.listSchoolResultQueue.mock.calls.at(-1)?.[1]).toBe('all')
    expect(w.find('[data-column-header=batch]').exists()).toBe(false)
    await w.get('[data-column-settings]').trigger('click')
    await w.get('[data-reset-columns]').trigger('click')
    expect(w.get('[data-column-header=batch]').text()).toBe('送审批次')
  })

  it('disambiguates identical titles by batch and short id before selection and publication', async () => {
    const title = '多尺度建模与实验分析'.repeat(8)
    api.listSchoolResultQueue.mockResolvedValue(schoolQueue.map((row,i) => ({
      ...row, id:i?'b1234567-89':'a', current_version:{title}, review_batch:{id:row.id,name:'送审',code:i?'fall':'spring'},
    })))
    const w = await page(ResultProcessingPage)
    const option = w.get('[aria-label="选择论文"] option[value="b1234567-89"]').text()
    expect(option).toMatch(/^b1234567 · 送审（fall）/)
    await w.get('[aria-label="送审批次"]').setValue('b')
    expect(w.findAll('[data-result-id]')).toHaveLength(1)
    expect(w.find('[data-action=publish-results]').exists()).toBe(false)
    expect(api.getSchoolResults).toHaveBeenCalledTimes(1)
    await w.get('input[type=search]').setValue('b1234567')
    api.getSchoolResults.mockResolvedValue({...schoolResult,thesis_id:'b1234567-89'})
    await w.get('[data-result-id="b1234567-89"] button').trigger('click')
    await flushPromises()
    await w.get('[data-action=publish-results]').trigger('click')
    expect(w.get('[role=dialog][open]').text()).toContain('b1234567 · 送审（fall）')
    expect(api.publishThesis).not.toHaveBeenCalled()
  })

  it('returns from a pre-publication correction to the original closeout group in one back step', async () => {
    const closeout = '/school/batch-rules?closeout=batch-1&group=corrections'
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/school/batch-rules', component: { template: '<div />' } },
      { path: '/school/results', component: ResultProcessingPage },
    ] })
    await router.push(closeout)
    await router.push({ path: '/school/results', query: { thesis: 'a', correction: 'req' }, state: { back: closeout } })
    api.listSchoolResultQueue.mockResolvedValue([{ ...schoolQueue[0], correction_state: 'AWAITING_SCHOOL' }])
    api.getSchoolResults.mockResolvedValue({ ...schoolResult, correction_state: 'AWAITING_SCHOOL' })
    api.listCorrections.mockResolvedValue([{ id:'req', thesis_id:'a', task_id:'task-a', version:3, status:'AWAITING_SCHOOL', notes:[], revision:null }])
    const pinia = createPinia()
    const { useAuthStore } = await import('@/stores/auth')
    useAuthStore(pinia).user = { id: 'school', role: 'school_reviewer', displayName: '学校审核员' }
    const w = mount(ResultProcessingPage, { global: { plugins: [pinia, router],
      stubs: { PortalLayout: { template: '<div><slot/></div>' } } } })
    await flushPromises()
    await w.get('a[href="/school/results?thesis=a"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ thesis:'a' })
    expect(w.get('[data-open-correction]').text()).toBe('核对更正')
    await w.findAll('button').find(button => button.text() === '返回批次收尾')!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(closeout)
  })

  it('lets school confirm a correction before publishing, but never publishes the blocked version', async () => {
    api.listSchoolResultQueue.mockResolvedValue([{...schoolQueue[0],correction_state:'AWAITING_SCHOOL'}])
    api.getSchoolResults.mockResolvedValue({...schoolResult,correction_state:'AWAITING_SCHOOL'})
    api.listCorrections.mockResolvedValue([{id:'req',thesis_id:'a',task_id:'task-a',version:3,status:'AWAITING_SCHOOL',notes:[],revision:null}])
    const w = await page(ResultProcessingPage)
    expect(w.get('[data-action=publish-results]').attributes('disabled')).toBeDefined()
    expect(api.listCorrections).toHaveBeenCalledWith('school','a')
    expect(w.get('[data-open-correction]').text()).toBe('核对更正')
    expect(w.text()).toContain('原评阅结果（尚未发布）')
    expect(w.text()).toContain('确认更正后仍需发布')
    expect(w.text()).not.toContain('已发布结果将同步更新')
    expect(w.get('[data-correction-reason]').exists()).toBe(true)
    await w.get('[data-correction-reason]').setValue('已复核')
    const confirm = vi.spyOn(window,'confirm').mockReturnValueOnce(false)
    try {
      await w.get('input[type=search]').setValue('不存在')
      expect((w.get('input[type=search]').element as HTMLInputElement).value).toBe('')
      expect((w.get('textarea').element as HTMLTextAreaElement).value).toBe('已复核')
    } finally { confirm.mockRestore() }
  })

  it('refreshes the selected publication, queue and correction after a competing school decision', async () => {
    const choice = {...schoolQueue[0],stage:'COMPLETED',allowed_actions:[]}
    const summary = {...schoolResult,stage:'COMPLETED',published:true,base_result_id:'base'}
    const request = {id:'req',task_id:'task-a',thesis_id:'a',version:3,notes:[],base_result_id:'base',
      base_revision_id:null,before:{total:80,payload:{topicValue:12}},revision:{id:'r',total:82,payload:{topicValue:14}}}
    api.listSchoolResultQueue.mockResolvedValueOnce([{...choice,correction_state:'AWAITING_SCHOOL'}]).mockResolvedValue([choice])
    api.getSchoolResults.mockResolvedValueOnce({...summary,summary_total:80,publication_no:1,
      effective_revision_id:null,correction_state:'AWAITING_SCHOOL'})
      .mockResolvedValue({...summary,summary_total:82,publication_no:2,effective_revision_id:'r'})
    api.listCorrections.mockResolvedValueOnce([{...request,status:'AWAITING_SCHOOL'}])
      .mockResolvedValue([{...request,status:'ACTIVATED',version:4}])
    api.correctionCommand.mockRejectedValueOnce({response:{status:409}})
    const w = await page(ResultProcessingPage)
    expect(w.get('[data-outcome]').text()).toContain('待确认更正，第 1 版仍有效')
    expect(w.get('.record-info strong').text()).toBe('待确认更正')
    await w.findAll('button').find(b => b.text().startsWith('待确认更正'))!.trigger('click')
    await w.get('[data-correction-reason]').setValue('本次核对')
    await w.findAll('button').find(b => b.text()==='确认更正并发布')!.trigger('click')
    await w.findAll('button').find(b => b.text()==='确认操作')!.trigger('click')
    await flushPromises()
    expect(api.correctionCommand).toHaveBeenCalledOnce()
    expect(w.get('[data-result-total]').text()).toContain('82.0')
    expect(w.get('[data-result-id="a"]').text()).toContain('已发布')
    expect(w.get('[data-outcome]').text()).toContain('第 2 版')
    expect(w.text()).toContain('更正已生效')
    expect(w.text()).toContain('更正记录已变化')
    expect(w.find('[data-correction-reason]').exists()).toBe(false)
    const leave = new Event('beforeunload', {cancelable:true})
    window.dispatchEvent(leave)
    expect(leave.defaultPrevented).toBe(false)
  })

  it('removes a terminated paper from the queue after a publication conflict without selecting another', async () => {
    const w = await page(ResultProcessingPage)
    api.publishThesis.mockRejectedValueOnce({ response: { status: 409 } })
    api.listSchoolResultQueue.mockResolvedValue([schoolQueue[1]])
    await w.get('[data-action=publish-results]').trigger('click')
    await w.get('[data-action=confirm-publish]').trigger('click')
    await flushPromises()
    expect(w.get('[role=alert]').text()).toContain('本次未发布')
    expect(w.find('[data-result-id="a"]').exists()).toBe(false)
    expect(w.find('[data-action=publish-results]').exists()).toBe(false)
    expect(api.getSchoolResults).toHaveBeenCalledOnce()
    expect(api.publishThesis).toHaveBeenCalledOnce()
  })

  it('never publishes a terminated detail even if the queue still permits publication', async () => {
    api.getSchoolResults.mockResolvedValue({ ...schoolResult, stage: 'TERMINATED' })
    const w = await page(ResultProcessingPage)
    expect(w.find('[data-action=publish-results]:enabled').exists()).toBe(false)
    expect(w.find('[data-action=confirm-publish]').exists()).toBe(false)
  })

  it('does not retry a successful publication if refreshing its queue fails', async () => {
    api.publishThesis.mockResolvedValue({stage:'COMPLETED'})
    api.listSchoolResultQueue.mockResolvedValueOnce(schoolQueue).mockRejectedValueOnce(new Error('刷新超时'))
    const w = await page(ResultProcessingPage)
    await w.get('[data-action=publish-results]').trigger('click')
    await w.get('[data-action=confirm-publish]').trigger('click')
    await flushPromises()
    expect(w.get('[role=alert]').text()).toContain('发布成功')
    expect(w.find('[data-action=confirm-publish]').exists()).toBe(false)
    api.listSchoolResultQueue.mockResolvedValue([
      schoolQueue[1], {...schoolQueue[0],stage:'COMPLETED',allowed_actions:[]},
    ])
    api.getSchoolResults.mockResolvedValue({...schoolResult,published:true,stage:'COMPLETED'})
    await w.get('[data-action=retry-results]').trigger('click')
    await flushPromises()
    expect(api.listSchoolResultQueue).toHaveBeenCalledTimes(3)
    expect(api.publishThesis).toHaveBeenCalledTimes(1)
    expect(api.getSchoolResults).toHaveBeenLastCalledWith('a')
    expect(w.get('h2.selected').text()).toBe('论文甲')
    expect(w.get('[data-export-pdf]').text()).toContain('下载已发布')
  })

  it('shows the selected title and opens corrections only for a published result', async () => {
    const wrapper = await page(ResultProcessingPage)
    expect(wrapper.get('h2.selected').text()).toBe('论文甲')
    expect(wrapper.findComponent({ name:'RealCorrectionPanel' }).exists()).toBe(false)
    api.getSchoolResults.mockResolvedValue({ ...schoolResult, thesis_id: 'b', published: true })
    await wrapper.get('select:not([data-time-scope])').setValue('b')
    await flushPromises()
    expect(wrapper.get('h2.selected').text()).toBe('论文乙')
    expect(wrapper.find('[data-export-pdf]').exists()).toBe(true)
    expect(wrapper.findComponent({ name:'RealCorrectionPanel' }).exists()).toBe(true)
  })

  it('shows the real school recommendation and pins publication to loaded id/version', async () => {
    const wrapper = await page(ResultProcessingPage)
    expect(wrapper.getComponent(ResultSummaryPanel).props('conclusion')).toBe('不通过')
    await wrapper.get('[data-action="publish-results"]').trigger('click')
    await flushPromises()
    expect(api.publishThesis).not.toHaveBeenCalled()
    expect(wrapper.get('[role="dialog"][open]').text()).toContain('论文甲')
    expect(wrapper.get('[role="dialog"]').text()).toContain('69')
    await wrapper.get('[data-action="confirm-publish"]').trigger('click')
    await flushPromises()
    expect(api.publishThesis).toHaveBeenCalledWith('a', 7, expect.objectContaining({ idempotencyKey: expect.any(String) }))
  })

  it('does not show a summary or allow publishing after school results fail', async () => {
    api.getSchoolResults.mockRejectedValueOnce(new Error('结果加载失败'))
    const wrapper = await page(ResultProcessingPage)
    expect(wrapper.get('[role="alert"]').text()).toContain('结果加载失败')
    expect(wrapper.findComponent(ResultSummaryPanel).exists()).toBe(false)
    expect(wrapper.get('[data-action="publish-results"]').attributes('disabled')).toBeDefined()
  })

  it('clears old school results and disables publish while a new selection loads', async () => {
    const wrapper = await page(ResultProcessingPage)
    api.getSchoolResults.mockReturnValueOnce(new Promise(() => {}))
    await wrapper.get('select:not([data-time-scope])').setValue('b')
    expect(wrapper.findComponent(ResultSummaryPanel).exists()).toBe(false)
    expect(wrapper.get('[data-action="publish-results"]').attributes('disabled')).toBeDefined()
  })

  it('reports publication failures without pretending the result was published', async () => {
    api.publishThesis.mockRejectedValueOnce(new Error('版本冲突，请刷新'))
    const wrapper = await page(ResultProcessingPage)
    await wrapper.get('[data-action="publish-results"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-action="confirm-publish"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('版本冲突')
    expect(wrapper.get('[data-action="publish-results"]').text()).not.toContain('结果已发布')
  })
})

it.each([StudentResultPage, SupervisorResultPage, ResultProcessingPage])('renders advice beside its anonymous result and explains an old snapshot (%s)', async component => {
  for (const legacy of [false, true]) {
    const items = [{ ...item, ...(legacy ? {} : {revision_advice:'请补充样本规模的对照表'}) }]
    const data = { items, snapshot_schema_version: legacy ? 1 : 2 }
    api.getPublishedResult.mockResolvedValue({ ...published, ...data })
    api.getSchoolResults.mockResolvedValue({ ...schoolResult, ...data })
    const wrapper = await page(component)
    const row = wrapper.get('[data-result-row]').text()
    expect(row).toContain(legacy ? '该发布版本未收录修改建议' : '请补充样本规模的对照表')
    expect(row).toContain('实验不充分')
    wrapper.unmount()
  }
})

it('does not show a filtered-out supervisor result or accept its late response', async () => {
  const wrapper = await page()
  let finish!: (value: typeof published) => void
  api.getPublishedResult.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  await wrapper.get('[data-supervised="b"]').trigger('click')
  await wrapper.get('input[type=search]').setValue('学生甲')
  finish({ ...published, thesis_id: 'b' })
  await flushPromises()
  expect(wrapper.findComponent(ResultSummaryPanel).exists()).toBe(false)
  expect(wrapper.find('[data-supervised="b"]').exists()).toBe(false)
  expect(api.getPublishedResult).toHaveBeenCalledTimes(2)
  await wrapper.get('[data-supervised="a"]').trigger('click')
  await flushPromises()
  expect(wrapper.getComponent(ResultSummaryPanel).props('average')).toBe(69)
})
