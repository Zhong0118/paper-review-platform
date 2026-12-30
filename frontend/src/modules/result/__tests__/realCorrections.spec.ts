import { createPinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import ReviewWorkspacePage from '@/modules/review/pages/ReviewWorkspacePage.vue'
import CorrectionApprovalPage from '@/modules/expert-management/pages/CorrectionApprovalPage.vue'
import { portalMenus } from '@/router/menus'

const api = vi.hoisted(() => ({ listExpertTasks: vi.fn(), getReviewRules: vi.fn(), getReviewDraft: vi.fn(),
  getReviewResult: vi.fn(), saveReviewDraft: vi.fn(), submitFinalReview: vi.fn(),
  getTaskCorrections: vi.fn(), listCorrections: vi.fn(), correctionCommand: vi.fn(), getReviewChecks: vi.fn() }))
vi.mock('@/api/expertTasks', () => api)
vi.mock('@/api/review', () => api)
vi.mock('@/api/reviewChecks', () => api)
vi.mock('@/api/corrections', () => api)
enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.resetAllMocks()
  api.listExpertTasks.mockResolvedValue([{ id: 'task-a', status: 'SUBMITTED', anonymous_title: '匿名论文' }])
  api.getReviewRules.mockResolvedValue({ version: 'pilot-single-v1', dimensions: [], bands: [] })
  api.getReviewResult.mockResolvedValue({ overallComment: '原正式结果' })
  api.getTaskCorrections.mockResolvedValue({ base_result_id: 'base-a', base_revision_id: null,
    current_payload: { overallComment: '原正式结果' }, requests: [] })
  api.correctionCommand.mockResolvedValue({ id: 'c1', task_id:'task-a', status: 'REQUESTED', version: 1, notes:[], revision:null })
})
afterEach(() => vi.unstubAllEnvs())

it('exposes the real platform correction menu', () => {
  expect(portalMenus('platform_reviewer', false).some(item => item.path === '/platform/corrections')).toBe(true)
})

it('opens platform approvals without injecting any demo services', async () => {
  api.listCorrections.mockResolvedValue([])
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/platform/corrections', component: CorrectionApprovalPage },
  ] })
  await router.push('/platform/corrections')
  const wrapper = mount(RouterView, { global: {
    plugins: [createPinia(), router],
    stubs: { PortalLayout: { template: '<div><slot/></div>' } },
  } })
  await flushPromises()
  expect(api.listCorrections).toHaveBeenCalledWith('platform')
  expect(wrapper.find('[aria-label="正式结果更正"]').exists()).toBe(true)
})

async function submittedReview() {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/expert/review', component: ReviewWorkspacePage }] })
  await router.push('/expert/review?task_id=task-a')
  const wrapper = mount(ReviewWorkspacePage, { global: {
    plugins: [createPinia(), router],
    stubs: { PortalLayout: { template: '<div><slot/><slot name="modal"/></div>' } },
  } })
  await flushPromises()
  return wrapper
}

it('lets the submitted expert request correction without reopening the PDF', async () => {
  const wrapper = await submittedReview()
  expect(wrapper.find('iframe').exists()).toBe(false)
  expect(wrapper.find('[data-action="request-real-correction"]').exists()).toBe(true)
  await wrapper.get('[data-correction-reason]').setValue('评分录入错误，请更正')
  await wrapper.get('[data-action="request-real-correction"]').trigger('click')
  await flushPromises()
  expect(api.correctionCommand).toHaveBeenCalledWith('request', 'task-a', {
    base_result_id: 'base-a', base_revision_id: null, reason: '评分录入错误，请更正',
  }, expect.any(String))
  expect(wrapper.text()).toContain('学校确认前，已发布的旧结果继续有效')
})

it('updates the locked review and requires rechecking the new baseline after a competing correction', async () => {
  const previous = { topicValue: 12, overallComment: '原评价' }
  const context = { base_result_id: 'base-a', base_revision_id: null, current_payload: previous, requests: [] }
  api.getReviewRules.mockResolvedValue({ dimensions: [{ key: 'topicValue', label: '选题价值', max_score: 15 }] })
  api.getReviewResult.mockResolvedValue(previous)
  api.getTaskCorrections.mockResolvedValueOnce(context).mockRejectedValueOnce(new Error('刷新失败'))
    .mockResolvedValue({ ...context, base_revision_id: 'new', current_payload: { topicValue: 14, overallComment: '新评价' } })
  api.correctionCommand.mockRejectedValueOnce({ response: { status: 409 } })
  const w = await submittedReview()
  const request = () => w.get('[data-action=request-real-correction]')
  await w.get('[data-correction-reason]').setValue('选题从 12 改为 14 分')
  await request().trigger('click')
  await flushPromises()
  expect(request().attributes('disabled')).toBeDefined()
  await w.get('[role=alert] button').trigger('click')
  await flushPromises()
  expect(w.get<HTMLInputElement>('[name=topicValue]:disabled').element.value).toBe('14')
  expect(w.get<HTMLTextAreaElement>('[name=overallComment]:disabled').element.value).toBe('新评价')
  expect(w.get<HTMLTextAreaElement>('[data-correction-reason]').element.value).toBe('选题从 12 改为 14 分')
  expect(request().attributes('disabled')).toBeDefined()
  expect(api.correctionCommand).toHaveBeenCalledOnce()
  await w.get('[data-correction-reason]').setValue('另需核对研究方法')
  await w.get('[data-confirm-baseline]').setValue(true)
  await request().trigger('click')
  expect(api.correctionCommand).toHaveBeenLastCalledWith('request', 'task-a', {
    base_result_id: 'base-a', base_revision_id: 'new', reason: '另需核对研究方法',
  }, expect.any(String))
})

it('opens the new request on reapplication while retaining the rejected record',async()=>{
  const {default:Panel} = await import('../components/RealCorrectionPanel.vue')
  const old = {id:'old',task_id:'task-a',status:'REJECTED',version:2,notes:[],revision:null}
  const created = {id:'new',task_id:'task-a',status:'REQUESTED',version:1,notes:[],revision:null}
  const context = {base_result_id:'base-a',base_revision_id:null,current_payload:{}}
  api.getTaskCorrections.mockResolvedValueOnce({...context,requests:[old]})
    .mockResolvedValue({...context,requests:[created,old]})
  api.correctionCommand.mockResolvedValueOnce(created)
  const w = mount(Panel,{global:{plugins:[createPinia()]},props:{mode:'expert',taskId:'task-a'}})
  await flushPromises()
  await w.get('textarea').setValue('再次核对')
  await w.get('[data-action=request-real-correction]').trigger('click')
  await flushPromises()
  expect((w.get('select').element as HTMLSelectElement).value).toBe('new')
  expect(w.get('.record').text()).toContain('待平台审批')
  expect(w.text()).toContain('取消申请')
  expect(w.findAll('option')).toHaveLength(2)
})

it('shows anonymous before/after content and requires confirmation before school activation', async () => {
  const { default: Panel } = await import('../components/RealCorrectionPanel.vue')
  api.listCorrections.mockResolvedValue([{ id: 'c1', task_id: 'task-a', thesis_id: 'paper-a', status: 'AWAITING_SCHOOL', version: 3,
    notes: [], before: { total: 70, payload: { issues: '原问题' } }, revision: { id: 'r1', total: 90, payload: { issues: '已核对问题' } } }])
  const wrapper = mount(Panel, { attachTo:document.body, global: { plugins: [createPinia()] }, props: { mode: 'school', thesisId: 'paper-a' } })
  await flushPromises()
  expect(wrapper.text()).toContain('原生效版本 · 70 分')
  expect(wrapper.text()).toContain('待确认更正 · 90 分')
  expect(wrapper.get('table[aria-label="更正前后对照"]').text()).toContain('主要问题')
  expect(wrapper.get('tr.changed').text()).toContain('已核对问题')
  await wrapper.get('[data-correction-reason]').setValue('核对完成')
  await wrapper.findAll('button').find(button => button.text().startsWith('确认更正'))!.trigger('click')
  expect(document.activeElement?.textContent).toBe('返回核对')
  expect(wrapper.get('.confirmation').text()).toContain('90 分')
  expect(wrapper.findAll('button').some(b => b.text()==='不予确认')).toBe(false)
  expect(api.correctionCommand).not.toHaveBeenCalled()
  await wrapper.findAll('button').find(button => button.text() === '确认操作')!.trigger('click')
  await flushPromises()
  expect(api.correctionCommand).toHaveBeenCalledWith('activate', 'c1', { version: 3, reason: '核对完成' }, expect.any(String))
})

it('prioritizes pending requests, guards unsaved decisions and confirms the visible task only', async () => {
  const { default: Panel } = await import('../components/RealCorrectionPanel.vue')
  const pending = { id:'c1', task_id:'task-one', status:'REQUESTED', version:1, notes:[{kind:'EXPERT_REQUEST',reason:'核查打分'}], revision:null }
  const other = {...pending, id:'c2', task_id:'task-two', version:3, notes:[]}
  api.listCorrections.mockResolvedValue([{...pending,id:'c3',task_id:'old-task',status:'REJECTED'},pending,other])
  const w = mount(Panel, { attachTo:document.body, global:{ plugins:[createPinia()] }, props:{mode:'platform'} })
  await flushPromises()
  expect(w.get('[data-request-id]').attributes('data-request-id')).toBe('c1')
  expect(w.get('textarea').attributes('required')).toBeDefined()
  api.correctionCommand.mockResolvedValueOnce({...other, status:'REJECTED', version:4})
  await w.get('textarea').setValue('需要核对')
  const confirm = vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  try {
    await w.get('input[type=search]').setValue('task-two')
    expect((w.get('textarea').element as HTMLTextAreaElement).value).toBe('需要核对')
    expect((w.get('input[type=search]').element as HTMLInputElement).value).toBe('')
    await w.get('[data-request-id="c2"]').trigger('click')
    expect((w.get('textarea').element as HTMLTextAreaElement).value).toBe('')
  } finally { confirm.mockRestore() }
  await w.get('textarea').setValue('不同意')
  await w.findAll('button').find(b=>b.text()==='驳回申请')!.trigger('click')
  expect(document.activeElement?.textContent).toBe('返回核对')
  await w.get('.confirmation').trigger('keydown.esc')
  expect(w.find('.confirmation').exists()).toBe(false)
  expect(document.activeElement).toBe(w.get('textarea').element)
  await w.findAll('button').find(b=>b.text()==='驳回申请')!.trigger('click')
  expect(w.get('.confirmation').text()).toContain('task-two')
  expect(w.get('.confirmation').text()).toContain('驳回')
  expect(api.correctionCommand).not.toHaveBeenCalled()
  await w.get('.confirmation button').trigger('click')
  await flushPromises()
  expect(api.correctionCommand).toHaveBeenCalledExactlyOnceWith('decide','c2',{version:3,reason:'不同意',decision:'REJECT'},expect.any(String))
  expect(w.get('[role=status]').text()).toContain('已驳回')
  expect(w.get('[role=status]').text()).toContain('task-two')
  await w.get('input[type=search]').setValue('old-task')
  expect(w.find('textarea').exists()).toBe(false)
  expect(w.findAll('[data-request-id]')).toHaveLength(1)
})

it('keeps closed-round history without offering platform or expert work', async () => {
  const { default: Panel } = await import('../components/RealCorrectionPanel.vue')
  const row = {id:'c', task_id:'task-one', version:1, status:'REQUESTED', notes:[{kind:'EXPERT_REQUEST',reason:'核对意见'}]}
  api.listCorrections.mockResolvedValue([{...row,round_closed:true}])
  const platform = mount(Panel, {global:{plugins:[createPinia()]},props:{mode:'platform'}})
  await flushPromises()
  expect(platform.text()).toContain('核对意见')
  expect(platform.text()).toContain('待审批0')
  expect(platform.find('textarea').exists()).toBe(false)
  api.getTaskCorrections.mockResolvedValue({round_closed:true,requests:[{...row,status:'APPROVED'}]})
  const expert = mount(Panel, {global:{plugins:[createPinia()]},props:{mode:'expert',taskId:row.task_id}})
  await flushPromises()
  expect(expert.text()).toContain('核对意见')
  expect(expert.text()).toContain('本轮送审已结束')
  expect(expert.find('textarea').exists()).toBe(false)
  expect(expert.text()).not.toContain('取消申请')
  expect(expert.text()).not.toContain('申请更正')
})

it('refreshes a stale decision without replaying it', async () => {
  const { default: Panel } = await import('../components/RealCorrectionPanel.vue')
  api.listCorrections.mockResolvedValue([{ id: 'c1', task_id: 'task-a', status: 'REQUESTED', version: 1, notes: [], revision: null }])
  api.correctionCommand.mockRejectedValue({ response: { status: 409 } })
  const wrapper = mount(Panel, { global: { plugins: [createPinia()] }, props: { mode: 'platform' } })
  await flushPromises()
  await wrapper.get('[data-correction-reason]').setValue('可以更正')
  await wrapper.findAll('button').find(button => button.text() === '批准更正')!.trigger('click')
  await wrapper.findAll('button').find(button => button.text() === '确认操作')!.trigger('click')
  await flushPromises()
  expect(api.correctionCommand).toHaveBeenCalledOnce()
  expect(api.listCorrections).toHaveBeenCalledTimes(2)
  expect(wrapper.text()).toContain('记录已变化')
})

it('offers explicit correction save and submit without an unwired exit action', async () => {
  const { default: Panel } = await import('../components/RealCorrectionPanel.vue')
  api.getTaskCorrections.mockResolvedValue({ base_result_id: 'base-a', base_revision_id: null,
    current_payload: { overallComment: '已批准的更正草稿' },
    requests: [{ id: 'c1', task_id: 'task-a', status: 'APPROVED', version: 2, notes: [], revision: null, draft_payload: {} }] })
  const wrapper = mount(Panel, { global: { plugins: [createPinia()] }, props: { mode: 'expert', taskId: 'task-a', dimensions: [] } })
  await flushPromises()
  expect(wrapper.find('[data-action="save-review-draft"]').exists()).toBe(true)
  expect(wrapper.find('[data-action="exit-review"]').exists()).toBe(false)
})

it('opens the specific school correction linked by the closeout checklist even with another history row', async () => {
  const {default:Panel} = await import('../components/RealCorrectionPanel.vue')
  const row = {task_id:'task-a',thesis_id:'paper-a', status:'ACTIVATED', version:1, notes:[], revision:null}
  api.listCorrections.mockResolvedValue([{...row,id:'old'}, {...row,id:'current',status:'AWAITING_SCHOOL'}])
  const w = mount(Panel,{global:{plugins:[createPinia()]},props:{mode:'school',thesisId:'paper-a',initialCorrectionId:'current'}})
  await flushPromises()
  expect((w.get('select').element as HTMLSelectElement).value).toBe('current')
})

function correctionContext(version = 2, advice = '已保存建议', status = 'APPROVED', id = 'c1') {
  const payload = { topicValue: 10, literatureTheory: 12, methodology: 16, innovation: 20,
    writingStandards: 0, resultsWorkload: 12, overallComment: '原评价', issues: '原问题', revisionAdvice: advice }
  return { base_result_id: 'base-a', base_revision_id: null,
    current_payload: payload,
    requests: [{ id, task_id: 'task-a', status, version, notes: [], revision: null,
      draft_payload: { ...payload } }] }
}

async function editing() {
  const { default: Panel } = await import('../components/RealCorrectionPanel.vue')
  const pinia = createPinia()
  api.getTaskCorrections.mockResolvedValue(correctionContext())
  const wrapper = mount(Panel, { props: { mode: 'expert', taskId: 'task-a' }, global: { plugins: [pinia] } })
  await flushPromises()
  for (const [name, value] of Object.entries({ topicValue: '13', 'evaluations.topicValue': '分项草稿',
    overallComment: '本地评价', mainIssues: '本地问题', revisionAdvice: '本地建议' })) {
    await wrapper.get(`[name="${name}"]`).setValue(value)
  }
  return { wrapper, pinia }
}

it('protects unsaved corrections from an accidental withdrawal', async () => {
  const { wrapper } = await editing()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false)
  try {
    await wrapper.findAll('button').find(b => b.text() === '取消申请')!.trigger('click')
    expect(confirm).toHaveBeenCalledOnce()
    expect(api.correctionCommand).not.toHaveBeenCalled()
    expect(wrapper.get<HTMLTextAreaElement>('[name="revisionAdvice"]').element.value).toBe('本地建议')
  } finally { confirm.mockRestore() }
})

it('retains unsaved corrections across access token rotation', async () => {
  const { wrapper, pinia } = await editing()
  const { useAuthStore } = await import('@/stores/auth')
  useAuthStore(pinia).accessToken = 'renewed'
  await flushPromises()
  expect(api.getTaskCorrections).toHaveBeenCalledOnce()
  expect(wrapper.get<HTMLTextAreaElement>('[name="revisionAdvice"]').element.value).toBe('本地建议')
})

it('protects unsaved corrections on refresh and navigation until discarded', async () => {
  api.getTaskCorrections.mockResolvedValue(correctionContext())
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/expert/review', component: ReviewWorkspacePage }, { path: '/login', component: { template: '<main />' } },
  ] })
  await router.push('/expert/review?task_id=task-a')
  const wrapper = mount(RouterView, { global: { plugins: [createPinia(), router],
    stubs: { PortalLayout: { template: '<div><slot/><slot name="modal"/></div>' } } } })
  await flushPromises()
  const draft = wrapper.get<HTMLTextAreaElement>('.correction-panel [name="revisionAdvice"]')
  await draft.setValue('尚未保存')
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  try {
    const reload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(reload)
    expect(reload.defaultPrevented).toBe(true)
    await router.push('/login')
    expect(router.currentRoute.value.path).toBe('/expert/review')
    expect(draft.element.value).toBe('尚未保存')
    await router.push('/login')
    expect(router.currentRoute.value.path).toBe('/login')
  } finally { confirm.mockRestore() }
})

it.each([500, 'timeout', 409])('retains unsaved fields when saving fails (%s) and compares a newer draft before explicit retry', async failure => {
  const { wrapper } = await editing()
  api.correctionCommand.mockRejectedValueOnce(failure === 'timeout' ? new Error('请求超时') : { response: { status: failure } })
  if (failure === 409) api.getTaskCorrections.mockResolvedValue(correctionContext(3, '另一窗口的新建议'))
  await wrapper.get('[data-action="save-review-draft"]').trigger('click')
  await flushPromises()
  expect(wrapper.find('[name="revisionAdvice"]').exists()).toBe(true)
  expect(wrapper.get<HTMLTextAreaElement>('[name="revisionAdvice"]').element.value).toBe('本地建议')
  expect(wrapper.get<HTMLTextAreaElement>('[name="overallComment"]').element.value).toBe('本地评价')
  expect(wrapper.get<HTMLTextAreaElement>('[name="mainIssues"]').element.value).toBe('本地问题')
  expect(wrapper.get<HTMLInputElement>('[name="topicValue"]').element.value).toBe('13')
  expect(wrapper.get<HTMLTextAreaElement>('[name="evaluations.topicValue"]').element.value).toBe('分项草稿')
  expect(api.correctionCommand).toHaveBeenCalledTimes(1)
  if (failure === 409) {
    expect(wrapper.text()).toContain('另一窗口的新建议')
    expect(wrapper.text()).toContain('版本 3')
    await wrapper.get('[data-action="keep-local-correction"]').trigger('click')
  } else {
    api.getTaskCorrections.mockRejectedValueOnce(new Error('刷新超时'))
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(wrapper.get<HTMLTextAreaElement>('[name="revisionAdvice"]').element.value).toBe('本地建议')
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
  }
  expect(api.correctionCommand).toHaveBeenCalledTimes(1)
  await wrapper.get('[data-action="save-review-draft"]').trigger('click')
  expect(api.correctionCommand.mock.calls[1]?.[2]).toMatchObject({ version: failure === 409 ? 3 : 2,
    payload: { topicValue: 13, evaluations: { topicValue: '分项草稿' }, revisionAdvice: '本地建议' } })
  const keys = api.correctionCommand.mock.calls.map(call => call[3])
  expect(keys[0] === keys[1]).toBe(failure !== 409)
})

it.each(['AWAITING_SCHOOL','ACTIVATED','CANCELLED','SCHOOL_REJECTED','forbidden'])('stops writes after stale or inaccessible request: %s', async status => {
  const { wrapper } = await editing()
  api.correctionCommand.mockRejectedValueOnce({ response: { status: status === 'forbidden' ? 403 : 409 } })
  api.getTaskCorrections.mockResolvedValue(correctionContext(4, '服务器版本', status))
  await wrapper.get('[data-action="save-review-draft"]').trigger('click')
  await flushPromises()
  expect(wrapper.find('[data-action="save-review-draft"]').exists()).toBe(false)
  expect(wrapper.find('[name="revisionAdvice"]').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('本地建议')
  expect(api.correctionCommand).toHaveBeenCalledTimes(1)
})

it('drops private edits and ignores late save responses on task or user changes', async () => {
  const { wrapper, pinia } = await editing()
  const { useAuthStore } = await import('@/stores/auth')
  let finish!: () => void
  api.correctionCommand.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({}) }))
  await wrapper.get('[data-action="save-review-draft"]').trigger('click')
  api.getTaskCorrections.mockResolvedValue(correctionContext(2, '新任务建议', 'APPROVED', 'c2'))
  await wrapper.setProps({ taskId: 'task-b' })
  await flushPromises()
  expect(wrapper.get<HTMLTextAreaElement>('[name="revisionAdvice"]').element.value).toBe('新任务建议')
  expect(wrapper.get('[data-action="save-review-draft"]').attributes('disabled')).toBeUndefined()
  await wrapper.get('[name="revisionAdvice"]').setValue('新任务私有草稿')
  api.getTaskCorrections.mockResolvedValue(correctionContext(2, '新身份建议', 'APPROVED', 'c2'))
  useAuthStore(pinia).setSession('test-session', { id:'another-expert',role:'expert',displayName:null })
  finish()
  await flushPromises()
  expect(wrapper.get<HTMLTextAreaElement>('[name="revisionAdvice"]').element.value).toBe('新身份建议')
  expect(wrapper.text()).not.toContain('已保存')
  useAuthStore(pinia).clearSession()
})

it('keeps the full local copy after failed submit and requires a fresh ACK on edit', async () => {
  const { wrapper } = await editing()
  api.getReviewChecks.mockResolvedValue({ status: 'COMPLETE', payload_hash: 'hash', rule_version:'rule',
    coverage: { dictionary_version:'dict', dictionary_entries:0 }, findings:[] })
  await wrapper.get('[data-action="check-comments"]').trigger('click')
  await flushPromises()
  await wrapper.get('[data-action="submit-final-review"]').trigger('click')
  expect(wrapper.findAll('button').find(b => b.text() === '取消申请')!.element.disabled).toBe(true)
  api.correctionCommand.mockRejectedValueOnce(new Error('提交超时'))
  await wrapper.get('.confirmation button').trigger('click')
  await flushPromises()
  expect(wrapper.get<HTMLTextAreaElement>('[name="revisionAdvice"]').element.value).toBe('本地建议')
  await wrapper.get('[name="revisionAdvice"]').setValue('调整后建议')
  expect(wrapper.get('[data-action="submit-final-review"]').attributes('disabled')).toBeDefined()
  expect(api.correctionCommand).toHaveBeenCalledTimes(1)
})

it('blocks a retry while the conflict refresh fails, then lets the expert explicitly use the server draft', async () => {
  const { wrapper } = await editing()
  api.correctionCommand.mockRejectedValueOnce({ response:{status:409} })
  api.getTaskCorrections.mockRejectedValueOnce(new Error('刷新失败'))
  await wrapper.get('[data-action="save-review-draft"]').trigger('click')
  await flushPromises()
  expect(wrapper.get<HTMLTextAreaElement>('[name="revisionAdvice"]').element.value).toBe('本地建议')
  expect(wrapper.get('[data-action="save-review-draft"]').attributes('disabled')).toBeDefined()
  api.getTaskCorrections.mockResolvedValue(correctionContext(3, '经核对的服务器版本'))
  await wrapper.get('[role="alert"] button').trigger('click')
  await flushPromises()
  await wrapper.get('[aria-label="更正草稿版本对照"]').findAll('button').find(b=>b.text()==='使用服务器草稿')!.trigger('click')
  expect(wrapper.get<HTMLTextAreaElement>('[name="revisionAdvice"]').element.value).toBe('经核对的服务器版本')
  expect(wrapper.get('[data-action="save-review-draft"]').attributes('disabled')).toBeUndefined()
  expect(api.correctionCommand).toHaveBeenCalledOnce()
})

it('aligns changed fields and shows unchanged comments once across differently ordered payloads', async () => {
  const { default: Panel } = await import('../components/RealCorrectionPanel.vue')
  api.listCorrections.mockResolvedValue([{id:'c', task_id:'t', thesis_id:'p', status:'AWAITING_SCHOOL',
    version:3, notes:[], before:{total:80,payload:{overallComment:'原评价',strengths:'用例充分',topicValue:10}},
    revision:{id:'r',total:81,payload:{topicValue:11,overallComment:'原评价',revisionAdvice:'补充对照'}}}])
  const w = mount(Panel, {global:{plugins:[createPinia()]},props:{mode:'school',thesisId:'p'}})
  await flushPromises()
  const table = w.get('table[aria-label="更正前后对照"]')
  expect(table.text().match(/原评价/g)).toHaveLength(1)
  expect(table.get('details').text()).toContain('原评价')
  expect(table.get('details').text()).not.toContain('补充对照')
  expect(table.findAll('tr.changed').map(row => row.findAll('td').map(cell => cell.text()))).toEqual([
    ['10','11'], ['用例充分','未填写'], ['未填写','补充对照'],
  ])
})

it('identifies the publication the school is changing, independent of the request counter', async () => {
  const { default: Panel } = await import('../components/RealCorrectionPanel.vue')
  const entry = {id:'req',task_id:'t',thesis_id:'p',status:'AWAITING_SCHOOL',version:7,notes:[],
    base_result_id:'result',base_revision_id:'r1',before:{total:80,payload:{topicValue:12}},
    revision:{id:'r2',total:82,payload:{topicValue:14}}}
  api.listCorrections.mockResolvedValue([entry])
  const props = {mode:'school' as const, thesisId:'p', paperTitle:'跨语种评测',
    schoolResult:{thesis_id:'p',base_result_id:'result',effective_revision_id:'r1',publication_no:2}}
  const w = mount(Panel,{global:{plugins:[createPinia()]},props})
  await flushPromises()
  expect(w.get('thead').text()).toContain('第 2 版')
  expect(w.get('thead').text()).not.toContain('第 7 版')
  expect(w.get('[data-correction-reason]').attributes('required')).toBeDefined()
  await w.get('[data-correction-reason]').setValue('已核实')
  await w.findAll('button').find(b=>b.text().startsWith('确认更正'))!.trigger('click')
  expect(w.get('.confirmation').text()).toContain('跨语种评测')
  expect(w.get('.confirmation').text()).toContain('第 2 版')
  await w.get('.confirmation').trigger('keydown.esc')
  await w.findAll('button').find(b=>b.text().startsWith('确认更正'))!.trigger('click')
  await w.setProps({schoolResult:{...props.schoolResult,effective_revision_id:'r0'}})
  expect(w.find('.confirmation').exists()).toBe(false)
  expect(w.get('thead').text()).not.toContain('第 2 版')
  expect(w.findAll('button').some(b=>b.text().startsWith('确认更正') && !b.element.disabled)).toBe(false)
})

it.each([['ACTIVATED', '已生效更正'], ['SCHOOL_REJECTED', '未获确认的更正']])('does not label a decided correction as waiting (%s)', async (status, label) => {
  const { default: Panel } = await import('../components/RealCorrectionPanel.vue')
  api.listCorrections.mockResolvedValue([{ id: 'c1', task_id: 't', thesis_id: 'paper', status, version: 4,
    notes: [], before: { total: 80, payload: {} }, revision: { id: 'r1', total: 82, payload: {} } }])
  const wrapper = mount(Panel, { global: { plugins: [createPinia()] }, props: { mode: 'school', thesisId: 'paper' } })
  await flushPromises()
  expect(wrapper.text()).toContain(label + ' · 82 分')
  expect(wrapper.text()).not.toContain('待确认更正')
})

it('returns to the unchanged correction for a stale check without reloading its baseline', async () => {
  const { wrapper } = await editing()
  api.getReviewChecks.mockResolvedValue({ status: 'COMPLETE', payload_hash: 'hash', rule_version:'rule',
    coverage: { dictionary_version:'dict', dictionary_entries:0 }, findings:[] })
  await wrapper.get('[data-action="check-comments"]').trigger('click')
  await flushPromises()
  await wrapper.get('[data-action="submit-final-review"]').trigger('click')
  api.getTaskCorrections.mockClear()
  api.correctionCommand.mockRejectedValueOnce({ response: { status: 409, data: { code: 'CHECK_ACK_REQUIRED' } } })
  await wrapper.get('.confirmation button').trigger('click')
  await flushPromises()
  expect(api.getTaskCorrections).not.toHaveBeenCalled()
  expect(wrapper.get('.review-checks').text()).toContain('重新检查')
  expect(wrapper.get<HTMLTextAreaElement>('[name="overallComment"]').element.value).toBe('本地评价')
  expect(wrapper.get('[data-action="submit-final-review"]').attributes('disabled')).toBeDefined()
})
