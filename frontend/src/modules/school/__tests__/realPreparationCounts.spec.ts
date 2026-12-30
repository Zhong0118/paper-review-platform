import { createRouter, createMemoryHistory } from 'vue-router'
import { createPinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Page from '../pages/PreparationListPage.vue'
import Panel from '../components/AnonymizationCheckPanel.vue'
import Table from '../components/SchoolThesisTable.vue'
import Pane from '@/components/app/ManuscriptPage.vue'
const api = vi.hoisted(() => ({ listSchoolTheses: vi.fn(), getSchoolThesis: vi.fn(), confirmAnonymization: vi.fn(), terminateThesis: vi.fn(), checkSensitiveThesis: vi.fn() }))
vi.mock('@/api/schoolReview', () => api)
vi.mock('@/api/sensitiveChecks', () => api)
enableAutoUnmount(afterEach)
afterEach(() => vi.unstubAllEnvs())
const row = (id: string, conclusion: string | null) => ({ id, version: 3, stage: 'PREPARING', allowed_actions: ['CONFIRM_ANONYMIZATION'], current_version: { title: id, files: [] }, anonymization: { report_id: 'check-1', auto_conclusion: conclusion, manual_conclusion: 'PASS' } })
beforeEach(() => { vi.stubEnv('VITE_DEMO_MODE', 'false'); vi.resetAllMocks(); api.listSchoolTheses.mockResolvedValue([]); api.getSchoolThesis.mockImplementation(async id => row(id, 'PASS')) })
async function page(path='/school/preparation', stubReader = false) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:pathMatch(.*)*', component: { render: () => null } }] })
  await router.push(path); await router.isReady()
  const wrapper = mount(Page, { global: { plugins: [createPinia(), router], stubs: {
    PortalLayout: { template: '<div><slot/></div>' },
    ...(stubReader && { ManuscriptPage: { template: '<div class="surface" tabindex="0" />', methods: { sync() {}, sharePosition() {} } } }),
  } } })
  await flushPromises()
  return wrapper
}
it('counts latest recorded automatic outcomes, excluding unknowns and ignoring search/manual decisions', async () => {
  api.listSchoolTheses.mockResolvedValue([row('a', 'PASS'), row('b', 'PASS'), row('c', 'REVIEW_REQUIRED'), row('d', 'FAIL'), row('e', null), row('f', 'OTHER')])
  const wrapper = await page()
  expect(wrapper.text()).toContain('最近一次自动检测')
  expect(wrapper.text()).toContain('不代表当前版本已通过')
  expect(wrapper.getComponent(Panel).props()).toEqual({ pass: 2, reviewRequired: 1, failed: 1 })
  await wrapper.get('input').setValue('a')
  expect(wrapper.getComponent(Table).props('rows')).toHaveLength(1)
  expect(wrapper.getComponent(Panel).props('pass')).toBe(2)
})
it('shows zero only for a successfully loaded empty list', async () => {
  const wrapper = await page()
  expect(wrapper.getComponent(Panel).props()).toEqual({ pass: 0, reviewRequired: 0, failed: 0 })
})
it('hides misleading zero counts on failure and supports retry', async () => {
  api.listSchoolTheses.mockRejectedValueOnce(new Error('加载失败'))
  const wrapper = await page()
  expect(wrapper.findComponent(Panel).exists()).toBe(false)
  expect(wrapper.get('[role="alert"]').text()).toContain('加载失败')
  await wrapper.get('[data-action="reload-preparation"]').trigger('click')
  await flushPromises()
  expect(wrapper.getComponent(Panel).props('pass')).toBe(0)
})
it('refreshes counts after a command and hides stale data if refresh fails', async () => {
  api.listSchoolTheses.mockResolvedValueOnce([row('a', 'PASS')]).mockResolvedValueOnce([row('a', 'REVIEW_REQUIRED')]).mockRejectedValueOnce(new Error('刷新失败'))
  api.confirmAnonymization.mockResolvedValue({ stage: 'READY_FOR_DISPATCH' })
  const wrapper = await page()
  wrapper.getComponent(Table).vm.$emit('select', 'a')
  await flushPromises()
  const approve = () => wrapper.findAll('button').find(button => button.text() === '通过匿名核验')!
  await approve().trigger('click')
  await flushPromises()
  expect(wrapper.getComponent(Panel).props('reviewRequired')).toBe(1)
  await approve().trigger('click')
  await flushPromises()
  expect(wrapper.findComponent(Panel).exists()).toBe(false)
  expect(wrapper.findComponent(Table).exists()).toBe(false)
  expect(wrapper.get('[role="alert"]').text()).toContain('刷新失败')
  expect(wrapper.get('[role="alert"]').text()).toContain('论文 a 已通过匿名核验')
  api.listSchoolTheses.mockResolvedValueOnce([row('b','PASS')])
  await wrapper.get('[data-action="reload-preparation"]').trigger('click')
  await flushPromises()
  expect(api.confirmAnonymization).toHaveBeenCalledTimes(2)
  expect(wrapper.text()).not.toContain('论文 a 已通过匿名核验')
})

it('checks the selected school anonymous file and reloads server allowed actions',async()=>{
  const item = {...row('a','PASS'),current_version:{id:'version-a',title:'论文',files:[{file_id:'file-a',purpose:'anonymous',filename:'a.pdf'}]}}
  api.listSchoolTheses.mockResolvedValue([item]);api.getSchoolThesis.mockResolvedValue(item);api.checkSensitiveThesis.mockResolvedValue({})
  const wrapper=await page()
  wrapper.getComponent(Table).vm.$emit('select','a');await flushPromises()
  await wrapper.get('[data-run-sensitive]').trigger('click');await flushPromises()
  expect(api.checkSensitiveThesis).toHaveBeenCalledWith('a',{expected_version:3,file_id:'file-a'},true)
  expect(api.listSchoolTheses).toHaveBeenCalledTimes(2)
})

it('describes available intake actions without claiming school upload or batch import',async()=>{
  const w=await page()
  expect(w.text()).not.toContain('代传')
  expect(w.text()).not.toContain('批量导入')
  expect(w.text()).toContain('匿名核验')
})

it('combines batch and school work filters and does not send a confirmed paper twice', async () => {
  const ready = { ...row('a', 'PASS'), stage: 'READY_FOR_DISPATCH', review_batch: { id: 'b1', name: '春季' } }
  const sent = { ...ready, id: 'b', dispatch_confirmed: true, allowed_actions: ['TERMINATE'] }
  api.listSchoolTheses.mockResolvedValue([ready, sent, { ...row('c', 'PASS'), review_batch: { id: 'b2', name: '秋季' } }])
  api.getSchoolThesis.mockResolvedValue(sent)
  const wrapper = await page()
  expect(api.getSchoolThesis).not.toHaveBeenCalled()
  const toggle = wrapper.get('[data-filter-toggle]')
  await toggle.trigger('click')
  expect(toggle.attributes('aria-expanded')).toBe('true')
  await wrapper.get('[data-batch-filter]').setValue('b1')
  await wrapper.get('[data-work-filter]').setValue('school')
  expect(wrapper.getComponent(Table).props('rows').map((r: { id: string }) => r.id)).toEqual(['a'])
  await wrapper.get('[data-work-filter]').setValue('sent')
  await toggle.trigger('click')
  expect(wrapper.get('[data-filter-summary]').text()).toContain('春季 · 已送出待派单')
  expect(wrapper.getComponent(Table).props('rows').map((r: { id: string }) => r.id)).toEqual(['b'])
  wrapper.getComponent(Table).vm.$emit('select', 'b')
  await flushPromises()
  expect(wrapper.text()).toContain('已送出，待平台派单')
  expect(wrapper.findAll('button').some(b => b.text() === '确认送出')).toBe(false)
  await wrapper.get('[data-back-to-list]').trigger('click')
  expect(wrapper.getComponent(Table).props('rows')).toHaveLength(1)
})

it('keeps both reading positions on detail refresh and resets the desk after file replacement', async () => {
  const detail = (anonymous = 'anonymous') => ({
    ...row('a', 'PASS'), current_version: { id: 'v1', title: 'a', files: [
      { purpose: 'original', file_id: 'original' }, { purpose: 'anonymous', file_id: anonymous },
    ] },
  })
  api.getSchoolThesis.mockImplementation(async () => detail())
  const w = await page('/school/preparation?thesis=a', true)
  const panes = w.findAllComponents(Pane)
  expect(panes).toHaveLength(2)
  panes.forEach(p => { p.vm.$emit('loaded', 10); p.vm.$emit('fit', 50) })
  await flushPromises()
  await w.get('[aria-label="PDF 物理页码"]').setValue('3')
  await w.get('[aria-label="放大"]').trigger('click')
  await w.get('[data-reason]').setValue('核对第三页')
  panes.forEach((p, i) => { p.element.scrollTop = 120 + i })
  await w.get('[aria-label="刷新详情"]').trigger('click')
  await flushPromises()
  expect(w.findAllComponents(Pane).map(p => [p.attributes('page'), p.attributes('zoom'), p.element.scrollTop]))
    .toEqual([['3', '75', 120], ['3', '75', 121]])
  expect(w.get<HTMLTextAreaElement>('[data-reason]').element.value).toBe('核对第三页')
  api.getSchoolThesis.mockResolvedValueOnce(detail('replacement'))
  await w.get('[aria-label="刷新详情"]').trigger('click')
  await flushPromises()
  expect(w.getComponent(Pane).attributes('page')).toBe('1')
  expect(w.get<HTMLTextAreaElement>('[data-reason]').element.value).toBe('')
})

it('guards cached school reasons on navigation and browser reload until cleared', async () => {
  api.listSchoolTheses.mockResolvedValue([row('a', 'PASS'), row('b', 'PASS')])
  const w = await page()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const reload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  try {
    await w.get('[data-view-id="a"]').trigger('click')
    await flushPromises()
    await w.get('[data-reason]').setValue('核验说明')
    await w.get('[data-next-paper]').trigger('click')
    await flushPromises()
    expect(confirm).not.toHaveBeenCalled()
    expect(reload()).toBe(false)
    await w.vm.$router.push('/school/progress')
    expect(w.vm.$router.currentRoute.value.path).toBe('/school/preparation')
    await w.get('[data-prev-paper]').trigger('click')
    await flushPromises()
    expect(w.get<HTMLTextAreaElement>('[data-reason]').element.value).toBe('核验说明')
    await w.get('[data-reason]').setValue('')
    expect(reload()).toBe(true)
    await w.vm.$router.push('/school/progress')
    expect(w.vm.$router.currentRoute.value.path).toBe('/school/progress')
  } finally { confirm.mockRestore() }
})

it('ignores a late access check on the last paper and closes the current desk if its file binding changes', async () => {
  let reject!: (error: unknown) => void
  const detail = (id: string, file = id) => ({
    ...row(id, 'PASS'), current_version: { id, title: id, files: [{ purpose: 'anonymous', file_id: file }] },
  })
  api.getSchoolThesis.mockImplementation(async id => detail(id))
  api.listSchoolTheses.mockResolvedValue([detail('a'), detail('b')])
  const wrapper = await page()
  await wrapper.get('[data-view-id="a"]').trigger('click')
  await flushPromises()
  api.getSchoolThesis.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail }))
  window.dispatchEvent(new Event('focus'))
  await wrapper.get('[data-next-paper]').trigger('click')
  await flushPromises()
  reject({ response: { status: 404 } })
  await flushPromises()
  expect(wrapper.get('.desk h1').text()).toBe('b')
  await wrapper.get('[data-reason]').setValue('旧版说明')
  let resolveRefresh!: (value: unknown) => void
  api.getSchoolThesis.mockImplementationOnce(() => new Promise(resolve => { resolveRefresh = resolve }))
  await wrapper.get('[aria-label="刷新详情"]').trigger('click')
  api.getSchoolThesis.mockResolvedValueOnce(detail('b', 'new-file'))
  window.dispatchEvent(new Event('focus'))
  await flushPromises()
  resolveRefresh(detail('b'))
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('稿件或查看权限已变更')
  expect(wrapper.find('.review, .surface').exists()).toBe(false)
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
  expect(api.confirmAnonymization).not.toHaveBeenCalled()
})

it('ignores an older detail after returning to the list and selecting a different paper', async () => {
  let resolve!: (value: unknown) => void
  api.listSchoolTheses.mockResolvedValue([row('a', 'PASS'), row('b', 'PASS')])
  api.getSchoolThesis.mockImplementationOnce(() => new Promise(r => { resolve = r }))
    .mockRejectedValueOnce(new Error('无权查看此论文'))
  const wrapper = await page()
  wrapper.getComponent(Table).vm.$emit('select', 'a')
  await flushPromises()
  await wrapper.get('[data-back-to-list]').trigger('click')
  wrapper.getComponent(Table).vm.$emit('select', 'b')
  await flushPromises()
  resolve(row('a', 'PASS'))
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('无权查看此论文')
  expect(wrapper.text()).not.toContain('通过匿名核验')
})

it('keeps a filtered batch and moves only between papers awaiting the same action', async () => {
  const review = { ...row('a','REVIEW_REQUIRED'), version_no: 2, checked_version_no: 1, review_batch: { id:'b1', name:'春季' } }
  api.listSchoolTheses.mockResolvedValue([review,{ ...review, id:'x',stage:'READY_FOR_DISPATCH' },
    { ...review, id:'y',review_batch:{id:'b2',name:'秋季'} },{...review,id:'b'}, {...review,id:'d',stage:'DRAFT'}])
  const w = await page()
  expect(w.getComponent(Table).props('rows')).toHaveLength(4)
  await w.get('[data-batch-filter]').setValue('b1')
  expect(w.text()).toContain('旧稿 V1')
  await w.get('[data-view-id="a"]').trigger('click')
  await flushPromises()
  await w.get('[data-next-paper]').trigger('click')
  await flushPromises()
  expect(api.getSchoolThesis.mock.calls.map(([id])=>id)).toEqual(['a','b'])
  expect(w.get('[data-next-paper]').attributes('disabled')).toBeDefined()
  await w.get('[data-back-to-list]').trigger('click')
  expect(w.getComponent(Table).props('rows')).toHaveLength(3)
  expect(w.get('tbody [aria-current="true"] [data-view-id]').attributes('data-view-id')).toBe('b')
})
it('requires a fresh review after a report conflict on the same manuscript', async () => {
  const detail = (report_id: string) => ({
    ...row('a','REVIEW_REQUIRED'), allowed_actions:['CONFIRM_ANONYMIZATION','REJECT_ANONYMIZATION'],
    anonymization:{report_id,auto_conclusion:'REVIEW_REQUIRED',findings:[{kind:'SCHOOL_TERM',severity:'WARN'}]},
  })
  api.getSchoolThesis.mockResolvedValueOnce(detail('old')).mockResolvedValue(detail('new'))
  api.confirmAnonymization.mockRejectedValueOnce({response:{status:409}})
  const w = await page('/school/preparation?thesis=a')
  await w.get('[data-decision="PASS"]').trigger('click')
  await w.get('[data-reason]').setValue('旧报告说明')
  await w.get('[data-confirm-decision]').trigger('click')
  await flushPromises()
  expect(api.confirmAnonymization).toHaveBeenCalledWith('a', {
    version:3, decision:'PASS', reason:'旧报告说明', expected_report_id:'old',
  }, expect.anything())
  expect(api.getSchoolThesis).toHaveBeenCalledTimes(2)
  expect(w.text()).toContain('重新核对')
  expect(w.get('[data-confirm-decision]').attributes('disabled')).toBeDefined()
  await w.get('[data-decision="PASS"]').trigger('click')
  expect((w.get('[data-reason]').element as HTMLTextAreaElement).value).toBe('')
  await w.get('[data-reason]').setValue('重新核对')
  await w.get('[data-confirm-decision]').trigger('click')
  expect(api.confirmAnonymization).toHaveBeenLastCalledWith('a', expect.objectContaining({expected_report_id:'new'}), expect.anything())
})

it('refreshes only the linked paper when a return decision becomes stale, without replaying it', async () => {
  const pending = { ...row('a','PASS'), allowed_actions:['CONFIRM_ANONYMIZATION','REJECT_ANONYMIZATION'] }
  api.getSchoolThesis.mockResolvedValueOnce(pending).mockResolvedValue({
    ...pending, version:4, stage:'READY_FOR_DISPATCH', allowed_actions:['CONFIRM_DISPATCH'],
  })
  api.confirmAnonymization.mockRejectedValueOnce({ response:{ status:409, data:{ code:'STATE_TRANSITION_DENIED' } } })
  const w = await page('/school/preparation?thesis=a')
  await w.get('[data-decision="REJECT"]').trigger('click')
  await w.get('[data-reason]').setValue('请修改校名')
  await w.get('[data-confirm-decision]').trigger('click')
  await flushPromises()
  expect(api.confirmAnonymization).toHaveBeenCalledTimes(1)
  expect(api.getSchoolThesis).toHaveBeenCalledTimes(2)
  expect(api.listSchoolTheses).not.toHaveBeenCalled()
  expect(w.find('[data-confirm-decision]').exists()).toBe(false)
  expect(w.text()).toContain('重新核对')
  expect(w.text()).toContain('确认送出')
})

it('pins draft termination to the displayed content and resets the reason on conflict', async () => {
  const paper = { ...row('a', null), stage: 'DRAFT', allowed_actions: ['TERMINATE'] }
  const draft = (title: string) => ({ ...paper, current_version: { title, files: [], content_revision: title } })
  api.getSchoolThesis.mockResolvedValueOnce(draft('旧题目')).mockResolvedValue(draft('新题目'))
  api.terminateThesis.mockRejectedValueOnce({ response: { status: 409 } })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  try {
    const w = await page('/school/preparation?thesis=a')
    await w.get('#stop-reason').setValue('取消评审')
    await w.get('[data-action=terminate-thesis]').trigger('click')
    await flushPromises()
    expect(api.terminateThesis).toHaveBeenCalledWith('a',
      { version: 3, reason: '取消评审', expected_content_revision: '旧题目' }, expect.anything())
    expect(w.text()).toContain('新题目')
    expect(w.get<HTMLTextAreaElement>('#stop-reason').element.value).toBe('')
    expect(api.terminateThesis).toHaveBeenCalledTimes(1)
  } finally { confirm.mockRestore() }
})

it('adds only current report page references to editable return feedback', async () => {
  api.getSchoolThesis.mockResolvedValue({
    ...row('a','REVIEW_REQUIRED'), allowed_actions:['CONFIRM_ANONYMIZATION','REJECT_ANONYMIZATION'],
    current_version:{id:'v1', title:'论文', files:[{file_id:'pdf', purpose:'anonymous'}]},
    anonymization:{report_id:'report', auto_conclusion:'REVIEW_REQUIRED', stale:false,
      source_metadata:{thesis_version_id:'v1',file_id:'pdf',page_count:4,uncertain_pages:[]},
      findings:[3,1,3].map(page_number=>({kind:'SCHOOL_TERM', source:'body', page_number,
        severity:'WARN', matched_text:'待核对原词', context:'原文片段'}))}
  })
  const w = await page('/school/preparation?thesis=a',true)
  await w.get('[data-decision="REJECT"]').trigger('click')
  await w.get('[data-reason]').setValue('另请核对封面')
  await w.get('[data-include-pages]').trigger('click')
  const reason = w.get<HTMLTextAreaElement>('[data-reason]').element.value
  expect(reason).toContain('另请核对封面')
  expect(reason).toContain('第 1、3 页')
  expect(reason).not.toMatch(/待核对原词|原文片段/)
  expect(api.confirmAnonymization).not.toHaveBeenCalled()
  await w.get('[data-confirm-decision]').trigger('click')
  expect(api.confirmAnonymization).toHaveBeenCalledWith('a',{version:3,decision:'REJECT',reason,expected_report_id:'report'},expect.anything())
})
it('never sends an internal explanation as a public rejection or on another paper', async () => {
  const risk={...row('a','REVIEW_REQUIRED'),allowed_actions:['CONFIRM_ANONYMIZATION','REJECT_ANONYMIZATION','TERMINATE'],
    anonymization:{report_id:'report',auto_conclusion:'REVIEW_REQUIRED',findings:[{kind:'SCHOOL_TERM',severity:'WARN'}]}}
  api.listSchoolTheses.mockResolvedValue([risk,{...risk,id:'b'}])
  api.getSchoolThesis.mockImplementation(async id=>({...risk,id}))
  const w=await page()
  await w.get('[data-view-id="a"]').trigger('click');await flushPromises()
  await w.get('[data-decision="PASS"]').trigger('click')
  expect(w.get('[data-confirm-decision]').attributes('disabled')).toBeDefined()
  await w.get('[data-reason]').setValue('内部说明')
  await w.get('[data-decision="REJECT"]').trigger('click')
  expect((w.get('[data-reason]').element as HTMLTextAreaElement).value).toBe('')
  await w.get('[data-reason]').setValue('请修改校名')
  await w.get('[data-next-paper]').trigger('click');await flushPromises()
  await w.get('[data-decision="REJECT"]').trigger('click')
  expect((w.get('[data-reason]').element as HTMLTextAreaElement).value).toBe('')
  await w.get('[data-prev-paper]').trigger('click');await flushPromises()
  expect((w.get('[data-reason]').element as HTMLTextAreaElement).value).toBe('请修改校名')
  await w.get('[data-confirm-decision]').trigger('click');await flushPromises()
  expect(api.confirmAnonymization).toHaveBeenCalledWith('a',{version:3,decision:'REJECT',reason:'请修改校名'},expect.anything())
})

it.each(['?thesis=a&thesis=b', '?thesis=', '?thesis=bad%2Fid'])('never falls back to another actionable paper for %s', async query => {
  const w = await page('/school/preparation'+query)
  expect(w.get('[role="alert"]').text()).toContain('论文链接无效')
  expect(api.listSchoolTheses).not.toHaveBeenCalled()
  expect(api.getSchoolThesis).not.toHaveBeenCalled()
  expect(w.find('[data-confirm-decision]').exists()).toBe(false)
})
it('opens exactly the paper identified by a direct link without loading peers',async()=>{
  const w = await page('/school/preparation?thesis=a')
  expect(api.getSchoolThesis).toHaveBeenCalledWith('a')
  expect(api.listSchoolTheses).not.toHaveBeenCalled()
  expect(w.find('[data-next-paper]').exists()).toBe(false)
  expect(w.get('[data-back-to-list]').text()).toBe('返回完整列表')
})

it('filters latest title and format warnings without changing automatic outcome counts', async () => {
  api.listSchoolTheses.mockResolvedValue([{...row('a','PASS'), title_not_found:true, format_issue_count:2},
    row('b','PASS'), {...row('c','PASS'), rules_changed:true}])
  const wrapper = await page()
  await wrapper.get('.risk input').setValue(true)
  expect(wrapper.getComponent(Table).props('rows')).toHaveLength(2)
  expect(wrapper.getComponent(Table).text()).toContain('规则已更新，需重检')
  expect(wrapper.getComponent(Table).text()).toContain('题名待核对')
  expect(wrapper.getComponent(Table).text()).toContain('格式提示 2 项')
  expect(wrapper.getComponent(Panel).props('pass')).toBe(3)
})

it('explains the relevant title warning and opens only the chosen paper', async () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  api.listSchoolTheses.mockResolvedValue([
    { ...row('a','PASS'), title_not_found:true, rules_changed:true },
    { ...row('b','PASS'), title_unchecked:true },
    { ...row('c','PASS'), title_not_found:true, current_version:{ title:'朱鹮栖息地演变研究', files:[] } },
  ])
  const w = await page()
  await w.get('.risk input').setValue(true)
  expect(w.find('[data-title-check="a"]').exists()).toBe(false)
  await w.get('[data-title-check="b"]').trigger('click')
  expect(w.get('dialog[open]').text()).toContain('未能核对')
  await w.get('dialog').trigger('cancel')
  expect(w.find('dialog[open]').exists()).toBe(false)
  await w.get('[data-title-check="c"]').trigger('click')
  const dialog = w.get('dialog[open]')
  expect(dialog.text()).toContain('朱鹮栖息地演变研究')
  expect(dialog.text()).toContain('前两页')
  expect(api.getSchoolThesis).not.toHaveBeenCalled()
  await dialog.get('[data-open-thesis]').trigger('click')
  await flushPromises()
  expect(api.getSchoolThesis).toHaveBeenCalledExactlyOnceWith('c')
  expect(w.find('dialog[open]').exists()).toBe(false)
})

it('distinguishes a failed, conflicting and completed decision without dropping the typed reason on failure', async () => {
  const pending = { ...row('a','PASS'), allowed_actions:['CONFIRM_ANONYMIZATION','REJECT_ANONYMIZATION'] }
  api.getSchoolThesis.mockResolvedValue(pending)
  api.confirmAnonymization.mockRejectedValueOnce(new Error('服务暂时不可用'))
    .mockRejectedValueOnce({ response:{ status:409 } }).mockResolvedValueOnce({})
  const w = await page('/school/preparation?thesis=a')
  const reject = async () => {
    await w.get('[data-decision="REJECT"]').trigger('click')
    await w.get('[data-reason]').setValue('请修改校名')
    await w.get('[data-confirm-decision]').trigger('click')
    await flushPromises()
    return w.get('footer [role="status"]')
  }
  let notice = await reject()
  expect(notice.classes()).toContain('danger')
  expect(notice.text()).toBe('服务暂时不可用')
  expect(w.get<HTMLTextAreaElement>('[data-reason]').element.value).toBe('请修改校名')
  notice = await reject()
  expect(notice.classes()).toContain('warning')
  notice = await reject()
  expect(notice.classes()).toContain('success')
  expect(notice.text()).toContain('已退回')
})
