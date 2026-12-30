import { createPinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount, type DOMWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const programApi=vi.hoisted(()=>({studentPrograms:vi.fn()}))
vi.mock('@/api/schoolPrograms',()=>programApi)
const api = vi.hoisted(() => ({
  getThesis: vi.fn(), createThesis: vi.fn(), patchThesis: vi.fn(), submitThesis: vi.fn(), deleteThesis: vi.fn(),
  listTheses:vi.fn(), fetchEligibility: vi.fn(), getMyDisciplines: vi.fn(), checkSensitiveThesis: vi.fn(), uploadThesisFile: vi.fn(), getFileContent: vi.fn(),
}))
vi.mock('@/api/theses', () => api)
vi.mock('@/api/sensitiveChecks', () => api)
vi.mock('@/api/files', () => api)
vi.mock('@/api/catalogs', () => ({getMyDisciplines:api.getMyDisciplines}))
vi.mock('@/api/auth', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/api/auth')>(),
  fetchEligibility: api.fetchEligibility,
}))

import Page from '../pages/ThesisEditPage.vue'
import Dashboard from '../pages/StudentDashboardPage.vue'
import { useAuthStore } from '@/stores/auth'

enableAutoUnmount(afterEach)
afterEach(() => vi.unstubAllEnvs())
const openBatch = { eligible:true, status:'ELIGIBLE', batch_status:'OPEN', batch_id:'autumn', batch_name:'秋季送审', batch_code:'AUT26' }
beforeEach(() => {
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.resetAllMocks()
  api.fetchEligibility.mockResolvedValue(openBatch)
  programApi.studentPrograms.mockResolvedValue({catalog_id:null,items:[]})
  api.getMyDisciplines.mockResolvedValue([{code:'0812',name:'计算机科学与技术'}])
})

const historical = {
  id: 'old-thesis', stage: 'DRAFT', version: 1, return_reason: null,
  allowed_actions: ['EDIT_THESIS', 'SUBMIT_THESIS'],
  anonymization: { auto_conclusion: null, manual_conclusion: null, findings: [] },
  current_version: { id: 'old-version', content_revision:'base', title: '旧论文', abstract: '旧摘要', discipline_code: '0812',
    discipline_name: '计算机科学与技术', keywords: ['盲审'], is_editable: true, files: [] },
  recent_events: [],
  student: { name: '旧学生', student_no: 'old-001', supervisor_name: '旧导师',
    degree_type: '工学硕士', tenant_name: '旧学校', college_name: '旧学院' },
  batch_name: '旧批次',
  review_batch: { id: 'old-batch', name: '旧批次', end_at: '2026-05-20T10:00:00Z' },
}

async function page(id='old-thesis') {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/student/thesis/edit', component: Page },
    { path: '/student/dashboard', component: { template: '<div>工作台</div>' } },
  ] })
  await router.push(`/student/thesis/edit?thesisId=${id}`)
  await router.isReady()
  const wrapper = mount(RouterView, { global: {
    plugins: [createPinia(), router],
    stubs: { PortalLayout: { template: '<div><slot/><slot name="modal"/></div>' }, RedactionPreview: true },
  } })
  await flushPromises()
  return wrapper
}

it.each([
  ['reject_anonymization', '请补充实验章节', '学校已退回材料', '请补充实验章节'],
  ['withdraw', '修改标题', '你已撤回论文', '修改标题'],
  ['anonymization_failed', 'ANONYMIZATION_FAILED', '匿名检测未通过', '匿名版'],
])('shows actionable %s feedback on the selected paper and in its editor', async (action, reason, title, hint) => {
  const returned = {...historical, return_reason:reason, recent_events:[{ action, reason, to_stage:'DRAFT' }]}
  api.getThesis.mockResolvedValue(returned)
  api.listTheses.mockResolvedValue([returned])
  api.fetchEligibility.mockResolvedValue({eligible:true, status:'ELIGIBLE', batch_id:'old-batch', batch_name:'旧批次'})
  const { w } = await dashboard()
  const editor = await page()
  const file = editor.get('[data-file-purpose="EXPERT_REVIEW"] input[type="file"]').element
  const focus = vi.spyOn(file, 'focus')
  await editor.get('[data-jump-anonymous]').trigger('click')
  expect(focus).toHaveBeenCalled()
  for (const view of [w,editor]) {
    expect(view.text()).toContain(title)
    expect(view.text()).toContain(hint)
    expect(view.text()).not.toContain('ANONYMIZATION_FAILED')
  }
})

it('renders the historical thesis identity without loading current eligibility', async () => {
  api.getThesis.mockResolvedValue(historical)
  api.fetchEligibility.mockResolvedValue({
    student_name: '新学生', student_no: 'new-001', supervisor_name: '新导师',
    degree_type: '理学博士', tenant_name: '新学校', college_name: '新学院',
    batch_name: '新批次', deadline: '2027-05-20T10:00:00Z',
  })
  const wrapper = await page()
  const identity = wrapper.get('[data-student-identity]').text()
  for (const value of ['旧学校', '旧学院', '旧学生', 'old-001', '旧导师', '工学硕士', '旧批次', '2026-05-20']) {
    expect(identity).toContain(value)
  }
  for (const value of ['新学校', '新学院', '新学生', '新导师', '理学博士', '新批次', '教授']) {
    expect(identity).not.toContain(value)
  }
  expect(api.getThesis).toHaveBeenCalledWith('old-thesis')
  expect(api.fetchEligibility).not.toHaveBeenCalled()
})

it('shows missing identity fields explicitly instead of demo or current values', async () => {
  api.getThesis.mockResolvedValue({
    ...historical, student: { name: '', student_no: '', supervisor_name: null,
      degree_type: null, tenant_name: '', college_name: '' },
    batch_name: '', review_batch: undefined,
  })
  api.fetchEligibility.mockResolvedValue({ batch_name: '当前批次', supervisor_name: '当前导师' })
  const wrapper = await page()
  const identity = wrapper.get('[data-student-identity]').text()
  expect(identity).toContain('未提供')
  expect(identity).toContain('未设置')
  for (const value of ['海岳大学', '2026-05-20', '赵文博教授', '当前批次', '当前导师']) {
    expect(identity).not.toContain(value)
  }
  expect(api.fetchEligibility).not.toHaveBeenCalled()
})


it('creates only after an explicit server-provided discipline is selected', async () => {
  api.getMyDisciplines.mockResolvedValue([{code:'0101',name:'哲学'}])
  api.createThesis.mockResolvedValue({id:'new-philosophy'})
  api.getThesis.mockResolvedValue({...historical,id:'new-philosophy'})
  const wrapper = await page('new')
  expect(api.createThesis).not.toHaveBeenCalled()
  expect(wrapper.get('[data-action="create-selected-draft"]').attributes('disabled')).toBeDefined()
  await wrapper.get('[data-action="open-discipline"]').trigger('click')
  await wrapper.get('[data-discipline="0101"]').trigger('click')
  expect(wrapper.get('[data-action="create-selected-draft"]').attributes('disabled')).toBeDefined()
  await wrapper.get('[data-create-title]').setValue('虚构哲学论文')
  await wrapper.get('[data-create-keywords]').setValue('方法，实验，理论，语义，框架，逻辑')
  expect(wrapper.get('[role=alert]').text()).toContain('已填写 6 个关键词')
  expect(wrapper.get('[data-action="create-selected-draft"]').attributes('disabled')).toBeDefined()
  await wrapper.get('[data-create-keywords]').setValue('方法，实验')
  await wrapper.get('[data-action="create-selected-draft"]').trigger('click')
  await flushPromises()
  expect(api.createThesis).toHaveBeenCalledWith(expect.objectContaining({title:'虚构哲学论文',keywords:['方法','实验'],discipline_code:'0101',discipline_name:'哲学'}))
})

it('keeps the new paper bound to the displayed batch and requires a fresh choice after reassignment', async () => {
  api.createThesis.mockRejectedValue({response:{data:{code:'VERSION_CONFLICT',message:'送审批次已变更'}}})
  const w = await page('new')
  expect(w.text()).toContain('秋季送审 · AUT26')
  await w.get('[data-create-title]').setValue('跨学期试验')
  await w.get('[data-create-keywords]').setValue('分组')
  await w.get('[data-action=open-discipline]').trigger('click')
  await w.get('[data-discipline="0812"]').trigger('click')
  await w.get('[data-action=create-selected-draft]').trigger('click')
  await flushPromises()
  expect(api.createThesis).toHaveBeenCalledWith(expect.objectContaining({expected_batch_id:'autumn'}))
  expect(w.get('[role=alert]').text()).toContain('送审批次已变更')
  expect(w.text()).toContain('原送审批次')
  expect(w.text()).toContain('秋季送审 · AUT26')
  expect(w.get('[data-action=create-selected-draft]').attributes('disabled')).toBeDefined()
  api.fetchEligibility.mockResolvedValue({...openBatch,batch_id:'new',batch_code:'AUT27'})
  await w.get('[data-refresh-batch]').trigger('click')
  await flushPromises()
  expect(w.text()).toContain('秋季送审 · AUT27')
  expect(w.get<HTMLInputElement>('[data-create-title]').element.value).toBe('跨学期试验')
  expect(w.get<HTMLInputElement>('[data-create-keywords]').element.value).toBe('分组')
  expect(w.get('[data-action=create-selected-draft]').attributes('disabled')).toBeDefined()
  expect(api.createThesis).toHaveBeenCalledTimes(1)
})

it('rechecks eligibility on direct entry and offers the existing paper even after a batch closes', async () => {
  api.fetchEligibility.mockResolvedValueOnce({eligible:false, status:'UNASSIGNED'})
    .mockResolvedValue({...openBatch, eligible:false, batch_status:'SUBMISSION_CLOSED',active_thesis_id:'old-thesis'})
  const w = await page('new')
  expect(w.text()).toContain('尚未分配')
  expect(w.find('[data-create-title]').exists()).toBe(false)
  await w.get('[data-refresh-batch]').trigger('click')
  await flushPromises()
  expect(w.get('[data-open-existing]').text()).toContain('已有论文')
  expect(programApi.studentPrograms).not.toHaveBeenCalled()
  expect(api.createThesis).not.toHaveBeenCalled()
})

it('does not create or fall back to demo choices when the directory fails', async () => {
  api.getMyDisciplines.mockRejectedValue(new Error('目录不可用'))
  const wrapper = await page('new')
  expect(wrapper.get('[role="alert"]').text()).toContain('目录不可用')
  expect(api.createThesis).not.toHaveBeenCalled()
  expect(wrapper.find('[data-action="open-discipline"]').exists()).toBe(false)
})


it('separates the saved draft from missing PDFs and clears each field error on correction', async () => {
  api.getThesis.mockResolvedValue({...historical, draft_eligibility_status:'ELIGIBLE',
    current_version:{...historical.current_version, abstract:''}})
  const wrapper = await page()
  expect(wrapper.get('[data-save-status]').text()).toContain('草稿已保存')
  const original = wrapper.get('[data-file-purpose="SCHOOL_ARCHIVE"]')
  const anonymous = wrapper.get('[data-file-purpose="EXPERT_REVIEW"]')
  expect(original.text()).toContain('未上传')
  expect(anonymous.text()).toContain('未上传')
  await wrapper.get('[data-action="open-submit-confirmation"]').trigger('click')
  await flushPromises()
  const abstract = wrapper.get('textarea[name="abstract"]')
  expect(wrapper.get('#' + abstract.attributes('aria-describedby')).text()).toContain('请填写论文摘要')
  await abstract.setValue('补充摘要')
  expect(wrapper.find('[data-validation-error]').exists()).toBe(false)
  await wrapper.get('[data-submit-checklist] button').trigger('click')
  expect(original.get('[data-validation-error]').text()).toContain('请上传原始版')
  const input = original.get('input[type="file"]')
  Object.defineProperty(input.element, 'files', {value:[new File(['pdf'], 'original.pdf', {type:'application/pdf'})]})
  await input.trigger('change')
  await vi.waitFor(() => expect(original.text()).toContain('待上传'))
  expect(wrapper.find('[data-validation-error]').exists()).toBe(false)
  expect(anonymous.text()).toContain('未上传')
})

const original = {file_id:'original-a', purpose:'original', filename:'A.pdf'}
const anonymous = {file_id:'anonymous-a', purpose:'anonymous', filename:'anonymous.pdf'}
const replacement = {file_id:'original-b', purpose:'original', filename:'B.pdf'}
const withMaterials = {
  ...historical, draft_eligibility_status:'ELIGIBLE',
  current_version:{...historical.current_version,files:[original,anonymous]},
}

async function choosePdf(input: Pick<DOMWrapper<Element>, 'element' | 'trigger'>, name: string) {
  const file = new File(['pdf'], name, { type: 'application/pdf' })
  Object.defineProperty(input.element, 'files', { configurable: true, value: [file] })
  await input.trigger('change')
}

it('restores the newly bound original after a failed anonymous replacement and submits the matched files', async () => {
  api.getThesis.mockResolvedValueOnce(withMaterials).mockResolvedValue({
    ...withMaterials,current_version:{...withMaterials.current_version,content_revision:'next',files:[replacement,anonymous]},
  })
  api.patchThesis.mockResolvedValue(withMaterials)
  api.uploadThesisFile.mockResolvedValueOnce({file_id:replacement.file_id,content_revision:'next'})
    .mockRejectedValueOnce(new Error('上传中断'))
  const w = await page()
  useAuthStore().accessToken = 'student-session'
  const archive = w.get('[data-file-purpose=SCHOOL_ARCHIVE]')
  const blind = w.get('[data-file-purpose=EXPERT_REVIEW]')
  await choosePdf(archive.get('input'),replacement.filename)
  await choosePdf(blind.get('input'),'anonymous-b.pdf')
  await vi.waitFor(() => {
    expect(archive.text()).toContain('待上传')
    expect(blind.text()).toContain('待上传')
  })
  await w.get('[data-action=save-draft]').trigger('click'); await flushPromises()
  expect(archive.text()).toContain('已上传')
  expect(blind.text()).toContain('待上传')
  for (const field of [archive,blind]) {
    await field.get('[data-action=delete-file]').trigger('click')
    await field.get('[data-action=restore-file]').trigger('click')
  }
  expect(archive.get('[data-file-name]').text()).toBe(replacement.filename)
  expect(blind.get('[data-file-name]').text()).toBe(anonymous.filename)
  await w.get('[data-action=open-submit-confirmation]').trigger('click'); await flushPromises()
  expect(w.get('[role="dialog"]').text()).toContain(replacement.filename)
  expect(w.get('[role="dialog"]').text()).toContain(anonymous.filename)
  await w.get('[data-action=confirm-submit]').trigger('click'); await flushPromises()
  expect(api.submitThesis).toHaveBeenCalledWith('old-thesis',1,'next',expect.anything())
  expect(api.uploadThesisFile).toHaveBeenCalledTimes(2)
})

it('shows rejected PDFs at the failing field until that file is replaced or removed', async () => {
  api.getThesis.mockResolvedValue(withMaterials)
  api.patchThesis.mockResolvedValue(withMaterials)
  api.uploadThesisFile.mockRejectedValueOnce({ response: { status: 422, data: { code: 'VALIDATION_FAILED' } } })
  const w = await page()
  useAuthStore().accessToken = 'student-session'
  const blind = w.get('[data-file-purpose=EXPERT_REVIEW]')
  await choosePdf(blind.get('input'), 'broken.pdf')
  await vi.waitFor(() => expect(blind.text()).toContain('待上传'))
  await w.get('[data-action=save-draft]').trigger('click')
  await flushPromises()
  expect(blind.get('[data-validation-error]').text()).toContain('PDF')
  expect(w.get('[data-action=save-draft]').attributes('disabled')).toBeDefined()
  await w.get('textarea[name=abstract]').setValue('重写摘要')
  await w.get('[data-action=open-submit-confirmation]').trigger('click')
  await flushPromises()
  expect(w.find('[role=dialog]').exists()).toBe(false)
  expect(blind.get('[data-validation-error]').text()).toContain('PDF')
  await blind.get('[data-action=delete-file]').trigger('click')
  await blind.get('[data-action=restore-file]').trigger('click')
  expect(blind.find('[data-validation-error]').exists()).toBe(false)
  expect(w.get('[data-action=save-draft]').attributes('disabled')).toBeUndefined()
})

it('blocks confirmation when a file binding changed even if its filename is unchanged', async () => {
  api.getThesis.mockResolvedValueOnce(withMaterials).mockResolvedValue({
    ...withMaterials,current_version:{...withMaterials.current_version,files:[{...original,file_id:'different'},anonymous]},
  })
  const w = await page()
  await w.get('[data-action=open-submit-confirmation]').trigger('click'); await flushPromises()
  expect(w.find('[role=dialog]').exists()).toBe(false)
  expect(w.get('[data-validation-error]').text()).toContain('核对')
})

it('keeps a newer selection while an earlier file finishes binding', async () => {
  api.getThesis.mockResolvedValue(withMaterials)
  api.patchThesis.mockResolvedValue(withMaterials)
  let finish!: (receipt:{file_id:string;content_revision:string}) => void
  api.uploadThesisFile.mockReturnValueOnce(new Promise(resolve=>{finish=resolve}))
  const w = await page()
  useAuthStore().accessToken = 'student-session'
  const field = w.get('[data-file-purpose=SCHOOL_ARCHIVE]')
  await choosePdf(field.get('input'),replacement.filename)
  await vi.waitFor(()=>expect(field.text()).toContain('待上传'))
  await w.get('[data-action=save-draft]').trigger('click'); await flushPromises()
  await choosePdf(field.get('input'),'C.pdf')
  await vi.waitFor(()=>expect(field.text()).toContain('C.pdf'))
  finish({file_id:replacement.file_id,content_revision:'next'})
  await flushPromises()
  expect(field.text()).toContain('待上传')
  expect(field.get('[data-file-name]').text()).toBe('C.pdf')
  await field.get('[data-action=delete-file]').trigger('click')
  await field.get('[data-action=restore-file]').trigger('click')
  expect(field.get('[data-file-name]').text()).toBe(replacement.filename)
})

it('saves both PDFs in revision order and retries only the pending file', async () => {
  const withOriginal = {...historical,current_version:{...historical.current_version,content_revision:'original-saved',files:[original]}}
  api.getThesis.mockResolvedValueOnce(historical).mockResolvedValue({
    ...historical,current_version:{...historical.current_version,content_revision:'both-saved',files:[original,anonymous]},
  })
  api.patchThesis.mockResolvedValueOnce(historical).mockResolvedValueOnce(withOriginal)
  api.uploadThesisFile.mockResolvedValueOnce({file_id:original.file_id,content_revision:'original-saved'})
    .mockRejectedValueOnce(new Error('上传中断')).mockResolvedValueOnce({file_id:anonymous.file_id,content_revision:'both-saved'})
  const wrapper = await page()
  useAuthStore().accessToken = 'student-session'
  for (const purpose of ['SCHOOL_ARCHIVE','EXPERT_REVIEW']) {
    const input = wrapper.get(`[data-file-purpose="${purpose}"] input[type="file"]`)
    await choosePdf(input,purpose === 'SCHOOL_ARCHIVE' ? original.filename : anonymous.filename)
  }
  await vi.waitFor(() => expect(wrapper.findAll('[data-file-name]')).toHaveLength(2))
  const save = wrapper.get('[data-action=save-draft]')
  await save.trigger('click'); await flushPromises()
  expect(api.uploadThesisFile).toHaveBeenNthCalledWith(1,expect.objectContaining({purpose:'original',revision:'base'}))
  expect(api.uploadThesisFile).toHaveBeenNthCalledWith(2,expect.objectContaining({purpose:'anonymous',revision:'original-saved'}))
  expect(wrapper.get('[data-file-purpose=SCHOOL_ARCHIVE]').text()).toContain('已上传')
  expect(wrapper.get('[data-file-purpose=EXPERT_REVIEW]').text()).toContain('待上传')
  expect(save.text()).toBe('重新保存')
  await save.trigger('click'); await flushPromises()
  expect(api.uploadThesisFile).toHaveBeenCalledTimes(3)
  expect(api.uploadThesisFile).toHaveBeenLastCalledWith(expect.objectContaining({purpose:'anonymous',revision:'original-saved'}))
  expect(wrapper.get('[data-save-status]').text()).toContain('已保存')
  expect(wrapper.text()).not.toContain('待上传')
})

it('reselects the original local program after metadata saved but an upload failed', async () => {
  const items = ['A','B'].map(code=>({code,name:'计算机'+code,official_code:'0812',official_name:'计算机科学与技术'}))
  programApi.studentPrograms.mockResolvedValue({catalog_id:'catalog',items})
  const saved = (code:string, content_revision:string) => ({...historical,current_version:{
    ...historical.current_version,content_revision,school_program:{code,name:'计算机'+code},
  }})
  const uploaded = saved('A','uploaded')
  api.getThesis.mockResolvedValueOnce(saved('A','base')).mockResolvedValue({
    ...uploaded,current_version:{...uploaded.current_version,files:[anonymous]},
  })
  api.patchThesis.mockResolvedValueOnce(saved('B','saved-B')).mockResolvedValueOnce(saved('A','saved-A'))
  api.uploadThesisFile.mockRejectedValueOnce(new Error('上传中断')).mockResolvedValueOnce({file_id:anonymous.file_id,content_revision:'uploaded'})
  const w=await page()
  useAuthStore().accessToken='student-session'
  async function choose(code:string) {
    await w.get('[data-action=open-discipline]').trigger('click')
    await w.get('input[type=search]').setValue('计算机')
    await w.get('[data-discipline='+code+']').trigger('click')
  }
  await choose('B')
  const input=w.get('[data-file-purpose=EXPERT_REVIEW] input[type=file]')
  Object.defineProperty(input.element,'files',{value:[new File(['pdf'],'anonymous.pdf',{type:'application/pdf'})]})
  await input.trigger('change')
  await vi.waitFor(()=>expect(w.findAll('[data-file-name]')).toHaveLength(1))
  const save=w.get('[data-action=save-draft]')
  await save.trigger('click'); await flushPromises()
  expect(save.text()).toBe('重新保存')
  await choose('A')
  await save.trigger('click'); await flushPromises()
  expect(api.patchThesis.mock.calls[1]?.[1]).toMatchObject({expected_content_revision:'saved-B',program:{catalog_id:'catalog',code:'A'}})
  expect(api.uploadThesisFile).toHaveBeenLastCalledWith(expect.objectContaining({revision:'saved-A'}))
  expect(w.get('[data-save-status]').text()).toContain('已保存')
})

it('keeps a confirmed replacement when rechecking fails and avoids a second upload', async () => {
  const draft = { ...historical, current_version:{...historical.current_version,files:[{file_id:'anon',purpose:'anonymous',filename:'a.pdf'}]},
    anonymization:{report_id:'report',auto_conclusion:'FAIL',findings:[{kind:'IDENTITY',source:'body',page_number:1,matched_text:'张某'}],
      source_metadata:{file_id:'anon',thesis_version_id:'old-version',terms_version:1,uncertain:false,uncertain_pages:[],page_count:1}} }
  api.getThesis.mockResolvedValueOnce(draft).mockResolvedValue({
    ...draft, current_version:{...draft.current_version,content_revision:'new',files:[{file_id:'new',purpose:'anonymous',filename:'updated.pdf'}]},
    anonymization:{...draft.anonymization,stale:true},
  })
  api.checkSensitiveThesis.mockRejectedValueOnce(new Error('offline'))
  const w = await page()
  await w.get('[data-redact-index="0"]').setValue(true)
  await w.get('[data-redact-preview]').trigger('click')
  w.getComponent({name:'RedactionPreview'}).vm.$emit('applied','new')
  await flushPromises()
  expect(api.checkSensitiveThesis).toHaveBeenCalledWith('old-thesis',{expected_version:1,file_id:'new'})
  expect(w.text()).toContain('匿名版已替换，未能确认复检结果')
  expect(w.get('[data-run-sensitive]').attributes('disabled')).toBeUndefined()
  expect(w.find('[data-redact-preview]').exists()).toBe(false)
  expect(api.uploadThesisFile).not.toHaveBeenCalled()
  expect(api.patchThesis).not.toHaveBeenCalled()
})

it.each(['draft', 'terms'])('drops the report and preview after the %s change in another window', async change => {
  const draft = {...historical,current_version:{...historical.current_version,files:[{file_id:'anon',purpose:'anonymous',filename:'a.pdf'}]},
    anonymization:{auto_conclusion:'FAIL',findings:[{page_number:1,matched_text:'张某',context:'作者张某'}],
      source_metadata:{file_id:'anon',thesis_version_id:'old-version',terms_version:1,uncertain:false,page_count:1}}}
  api.getFileContent.mockImplementationOnce(() => new Promise(() => {}))
  api.getThesis.mockResolvedValueOnce(draft).mockResolvedValue(change === 'draft'
    ? {...draft,current_version:{...draft.current_version,content_revision:'replaced'}}
    : {...draft,anonymization:{...draft.anonymization,source_metadata:{...draft.anonymization.source_metadata,terms_version:2}}})
  const w=await page()
  await w.get('[data-preview-page="1"]').trigger('click'); await flushPromises()
  expect(w.get('.pdf-preview .surface').exists()).toBe(true)
  expect(api.getFileContent).toHaveBeenCalledWith('anon', expect.any(AbortSignal))
  expect(w.text()).toContain('作者张某')
  window.dispatchEvent(new Event('focus')); await flushPromises()
  expect(w.find('.pdf-preview').exists()).toBe(false)
  expect(w.text()).not.toContain('作者张某')
  expect(api.getFileContent.mock.calls[0]![1].aborted).toBe(true)
})

it('saves draft metadata before running the bound anonymous check and renders the returned report', async () => {
  const draft = {...historical,current_version:{...historical.current_version,files:[{file_id:'anonymous-a',purpose:'anonymous',filename:'anonymous.pdf'}]}}
  api.getThesis.mockResolvedValue(draft)
  api.patchThesis.mockResolvedValue(draft)
  api.checkSensitiveThesis.mockResolvedValue({auto_conclusion:'PASS',manual_conclusion:null,stale:false,findings:[],source_metadata:{file_id:'anonymous-a',thesis_version_id:'old-version',title_status:'FOUND',terms_version:4,uncertain:false,uncertain_pages:[],page_count:1}})
  const wrapper = await page()
  expect(wrapper.get('[data-file-purpose="EXPERT_REVIEW"]').text()).toContain('已上传')
  expect(wrapper.text()).not.toContain('0.0 KB')
  await wrapper.get('[data-run-sensitive]').trigger('click');await flushPromises()
  expect(api.patchThesis).toHaveBeenCalledWith('old-thesis',expect.objectContaining({title:'旧论文'}))
  expect(api.checkSensitiveThesis).toHaveBeenCalledWith('old-thesis',{expected_version:1,file_id:'anonymous-a'})
  expect(wrapper.get('[data-sensitive-report]').text()).toContain('本校词表版本 4')
})

it('does not check an old server file when the user removes the selected anonymous material',async()=>{
  const draft={...historical,current_version:{...historical.current_version,files:[{file_id:'anonymous-a',purpose:'anonymous',filename:'anonymous.pdf'}]}}
  api.getThesis.mockResolvedValue(draft);api.patchThesis.mockResolvedValue(draft)
  const wrapper=await page()
  await wrapper.get('[data-file-purpose="EXPERT_REVIEW"] [data-action="delete-file"]').trigger('click')
  expect(wrapper.get('[data-file-purpose="EXPERT_REVIEW"]').text()).toContain('服务器仍保留原文件')
  expect(wrapper.get('[data-submit-checklist]').text()).toContain('恢复使用')
  await wrapper.get('[data-run-sensitive]').trigger('click');await flushPromises()
  expect(api.checkSensitiveThesis).not.toHaveBeenCalled()
  expect(wrapper.text()).toContain('请先选择匿名 PDF 材料')
  const field = wrapper.get('[data-file-purpose="EXPERT_REVIEW"]')
  await field.get('[data-action="restore-file"]').trigger('click')
  expect(field.get('[data-file-name]').text()).toBe('anonymous.pdf')
  expect(field.text()).toContain('已上传')
  expect(wrapper.get('[data-save-status]').text()).toContain('草稿已保存')
  expect(field.find('[data-validation-error]').exists()).toBe(false)
  expect(api.uploadThesisFile).not.toHaveBeenCalled()
})

it('lists simultaneous missing materials and a closed discipline without blocking a suspended existing eligibility', async () => {
  api.getMyDisciplines.mockResolvedValue([])
  api.getThesis.mockResolvedValue({...historical, draft_eligibility_status:'SUSPENDED'})
  const w = await page()
  const panel = w.get('[data-submit-checklist]')
  for (const text of ['资格已暂停','仍可提交','不在本校开放目录','请上传原始版','请上传匿名版']) expect(panel.text()).toContain(text)
  await w.get('[data-action="open-submit-confirmation"]').trigger('click')
  expect(w.find('[role=dialog]').exists()).toBe(false)
})

it('selects a local code by official name and sends its pinned catalog along with canonical discipline', async () => {
  programApi.studentPrograms.mockResolvedValue({catalog_id:'catalog-b',items:[
    {code:'0007',name:'虚构乙专业',official_code:'0812',official_name:'计算机科学与技术'}]})
  api.createThesis.mockResolvedValue({...historical,id:'new-id'})
  api.getThesis.mockResolvedValue({...historical,id:'new-id'})
  const wrapper=await page('new')
  await wrapper.get('[data-action="open-discipline"]').trigger('click')
  await wrapper.get('input[type=search]').setValue('计算机')
  await wrapper.get('[data-discipline="0007"]').trigger('click')
  expect(wrapper.get('[data-action="create-selected-draft"]').attributes('disabled')).toBeDefined()
  await wrapper.get('[data-create-title]').setValue('虚构哲学论文')
  await wrapper.get('[data-create-keywords]').setValue('方法，实验')
  await wrapper.get('[data-action="create-selected-draft"]').trigger('click')
  await flushPromises()
  expect(api.createThesis.mock.calls[0]?.[0]).toMatchObject({discipline_code:'0812',discipline_name:'计算机科学与技术'})
  expect(api.createThesis).toHaveBeenCalledWith(expect.objectContaining({
    program:{catalog_id:'catalog-b',code:'0007'}}))
})

it('keeps author input on a catalog change and rejects double clicks while creating', async()=>{
  let reject!: (error:Error)=>void
  api.createThesis.mockImplementation(()=>new Promise((_,r)=>{reject=r}))
  const w=await page('new')
  await w.get('[data-create-title]').setValue('目录变化时保留标题')
  await w.get('[data-create-keywords]').setValue('唯一关键词')
  await w.get('[data-action="open-discipline"]').trigger('click')
  await w.get('[data-discipline="0812"]').trigger('click')
  await w.get('[data-action="create-selected-draft"]').trigger('click')
  await w.get('[data-action="create-selected-draft"]').trigger('click')
  expect(api.createThesis).toHaveBeenCalledTimes(1)
  reject(new Error('目录已变更'));await flushPromises()
  expect(w.get('[role=alert]').text()).toContain('目录已变更')
  expect((w.get('[data-create-title]').element as HTMLInputElement).value).toBe('目录变化时保留标题')
  expect((w.get('[data-create-keywords]').element as HTMLInputElement).value).toBe('唯一关键词')
})

it('uses the loaded revision and keeps all local fields when another tab wins',async()=>{
  api.getThesis.mockResolvedValue({...historical,current_version:{...historical.current_version,content_revision:'revision-a'}})
  api.patchThesis.mockRejectedValue({response:{status:409,data:{code:'VERSION_CONFLICT'}}})
  const w=await page()
  await w.get('input[name=title]').setValue('本页唯一输入')
  await w.get('[data-action=save-draft]').trigger('click');await flushPromises()
  expect(api.patchThesis).toHaveBeenCalledWith('old-thesis',expect.objectContaining({expected_content_revision:'revision-a'}))
  expect(w.get('[data-save-status]').text()).toContain('其他')
  expect((w.get('input[name=title]').element as HTMLInputElement).value).toBe('本页唯一输入')
  expect(api.getThesis).toHaveBeenCalledTimes(1)
})

it('keeps input on an existing-thesis conflict and offers its verified destination',async()=>{
  api.createThesis.mockRejectedValue({response:{data:{code:'VERSION_CONFLICT',data:{id:'owned-existing'},message:'本批已有论文'}}})
  api.getThesis.mockResolvedValue({...historical,id:'owned-existing'})
  const w=await page('new')
  await w.get('[data-create-title]').setValue('冲突仍保留')
  await w.get('[data-create-keywords]').setValue('实验')
  await w.get('[data-action=open-discipline]').trigger('click')
  await w.get('[data-discipline="0812"]').trigger('click')
  await w.get('[data-action=create-selected-draft]').trigger('click'); await flushPromises()
  expect((w.get('[data-create-title]').element as HTMLInputElement).value).toBe('冲突仍保留')
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
  try {
    await w.get('[data-open-existing]').trigger('click');await flushPromises()
    expect(api.getThesis).not.toHaveBeenCalled()
    await w.get('[data-open-existing]').trigger('click');await flushPromises()
  } finally { confirm.mockRestore() }
  expect(api.getThesis).toHaveBeenCalledWith('owned-existing')
})

it.each([null,'bound'])('empty directory %s never selects an official fallback', async catalog_id=>{
  api.getMyDisciplines.mockResolvedValue(catalog_id?[{code:'0835',name:'软件工程'}]:[])
  programApi.studentPrograms.mockResolvedValue({catalog_id,items:[]})
  const w=await page('new')
  await w.get('[data-create-title]').setValue('保留待维护的论文')
  await w.get('[data-create-keywords]').setValue('实验')
  expect(w.get('[data-action=create-selected-draft]').attributes('disabled')).toBeDefined()
  expect(w.text()).toContain('联系学校审核员')
  expect(api.createThesis).not.toHaveBeenCalled()
})

async function dashboard() {
  const router=createRouter({history:createMemoryHistory(),routes:[
    {path:'/student/dashboard',component:Dashboard},
    {path:'/student/results',component:{template:'<p>结果页</p>'}},
    {path:'/student/thesis/edit',component:{template:'<p>编辑页</p>'}},
  ]})
  await router.push('/student/dashboard')
  const w=mount(RouterView,{global:{plugins:[createPinia(),router],stubs:{PortalLayout:{template:'<div><slot/><slot name="modal"/></div>'}}}})
  await flushPromises()
  return { w, router }
}

it.each([
  ['UNASSIGNED', null, '尚未分配送审批次'],
  ['ELIGIBLE', 'DRAFT', '批次尚未开放'],
  ['ELIGIBLE', 'SUBMISSION_CLOSED', '批次已关闭新增'],
  ['ELIGIBLE', 'ARCHIVED', '批次已归档'],
  ['SUSPENDED', 'OPEN', '已暂停新建资格'],
])('explains %s / %s without treating it as a list error', async (status, batch_status, reason) => {
  api.fetchEligibility.mockResolvedValue({eligible:false, status, batch_status, batch_name:batch_status ? '春季' : ''})
  api.listTheses.mockResolvedValue([])
  const { w } = await dashboard()
  expect(w.text()).toContain(reason)
  expect(w.text()).not.toContain('新建论文后可')
  expect(w.text()).not.toContain('论文列表加载失败')
  expect(w.find('[data-action=create-thesis]').exists()).toBe(false)
  expect(w.text()).not.toContain('还没有论文记录')
  expect(w.get('[data-action=refresh-eligibility]').text()).toContain('刷新资格')
})

it('refreshes a new assignment without losing the paper search or creating a draft', async () => {
  api.fetchEligibility.mockResolvedValueOnce({eligible:false, status:'UNASSIGNED', batch_name:''})
    .mockResolvedValue({eligible:true, status:'ELIGIBLE', batch_status:'OPEN', batch_id:'new', batch_name:'秋季', batch_code:'A26'})
  api.listTheses.mockResolvedValue([historical, {...historical, id:'other', batch_name:'春季'}])
  const { w, router } = await dashboard()
  await w.get('[data-search-theses]').setValue('春季')
  await w.get('[data-action=refresh-eligibility]').trigger('click')
  await flushPromises()
  expect(api.fetchEligibility).toHaveBeenCalledTimes(2)
  expect(w.text()).toContain('秋季 · A26')
  expect(w.findAll('[data-thesis-id]')).toHaveLength(1)
  expect(w.get('[data-thesis-id]').attributes('data-thesis-id')).toBe('other')
  await w.get('[data-action=create-thesis]').trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe('/student/thesis/edit')
  expect(api.createThesis).not.toHaveBeenCalled()
})

it('keeps saved theses visible when eligibility fails and allows retry', async () => {
  api.fetchEligibility.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
    eligible:true, status:'ELIGIBLE', batch_status:'OPEN', batch_id:'new-batch', batch_name:'秋季',
  })
  api.listTheses.mockResolvedValue([historical])
  const { w } = await dashboard()
  expect(w.text()).toContain('旧论文')
  expect(w.find('[data-action=create-thesis]').exists()).toBe(false)
  await w.get('[data-action=retry-eligibility]').trigger('click')
  await flushPromises()
  expect(w.text()).toContain('秋季')
  expect(w.get('[data-action=create-thesis]').attributes('disabled')).toBeUndefined()
})

it('guides first-time authors and shows the server timestamp in Beijing time', async () => {
  api.fetchEligibility.mockResolvedValue({eligible:true, status:'ELIGIBLE', batch_id:'old-batch', batch_name:'旧批次'})
  api.listTheses.mockResolvedValue([{...historical, updated_at:'2026-12-10T17:23:04Z',
    allowed_actions:[...historical.allowed_actions,'DELETE_DRAFT']}])
  const { w } = await dashboard()
  expect(w.text()).toContain('请完善材料并提交')
  expect(w.text()).not.toContain('重新提交')
  expect(w.text()).toContain('2026/12/11 01:23:04')
})

it('uses the school paper number and shows which publication is effective during a correction', async () => {
  api.listTheses.mockResolvedValue([{...historical, stage:'COMPLETED', allowed_actions:['VIEW_RESULT'],
    publication:{publication_no:2, correction_pending:true}}, {...historical, id:'another-thesis'}])
  const { w } = await dashboard()
  await w.get('[data-search-theses]').setValue('old-thes')
  expect(w.text()).toContain('old-thes')
  expect(w.text()).not.toContain('old-vers')
  expect(w.text()).toContain('更正处理中')
  expect(w.text()).toContain('第 2 版仍有效')
  expect(w.get('[data-action=view-result]').text()).toBe('查看结果')
})

it('protects the draft snapshot in the dialog and refreshes after another window saves', async () => {
  const draft = {...historical, allowed_actions:['EDIT_THESIS','DELETE_DRAFT']}
  api.listTheses.mockResolvedValueOnce([draft]).mockResolvedValue([{...draft,
    current_version:{...draft.current_version, title:'最新题名', content_revision:'new'}}])
  api.deleteThesis.mockRejectedValueOnce({response:{status:409}})
  const { w } = await dashboard()
  await w.get('[data-action=delete-draft]').trigger('click')
  await w.get('[data-action=confirm-delete-draft]').trigger('click')
  await flushPromises()
  expect(api.deleteThesis).toHaveBeenCalledWith(draft.id, 'base')
  expect(w.find('[role=dialog]').exists()).toBe(false)
  expect(w.text()).toContain('最新题名')
  expect(w.text()).toContain('未删除')
})

it('drops an open deletion confirmation on browser navigation to a different list', async () => {
  api.fetchEligibility.mockResolvedValue({eligible:true, status:'ELIGIBLE', batch_id:'old-batch', batch_name:'旧批次'})
  api.listTheses.mockResolvedValue([{...historical, allowed_actions:['EDIT_THESIS','DELETE_DRAFT']}])
  const { w, router } = await dashboard()
  useAuthStore().user = { id:'student-one', role:'student', tenantId:'school', displayName:'学生' }
  await flushPromises()
  expect(w.find('[data-time-scope]').exists()).toBe(false)
  await w.get('[data-action=delete-draft]').trigger('click')
  const confirmation = w.get('[role=dialog]').text()
  api.listTheses.mockResolvedValue([{...historical, id:'new-id', current_version:{ ...historical.current_version, title:'另一篇' }}])
  await router.push({ query:{time_scope:'past_year'} })
  await flushPromises()
  expect(w.text()).toContain('另一篇')
  expect(w.get<HTMLSelectElement>('[data-time-scope]').element.value).toBe('past_year')
  expect(w.find('[role=dialog]').exists()).toBe(false)
  expect(confirmation).toContain('旧论文')
})

it.each([
  ['ELIGIBLE','OPEN'], ['SUSPENDED','OPEN'], ['ELIGIBLE','SUBMISSION_CLOSED'],
])('continues the authorized draft without creating another (%s / %s)', async (status, batch_status) => {
  api.fetchEligibility.mockResolvedValue({eligible:status==='ELIGIBLE' && batch_status==='OPEN',
    status,batch_status,batch_id:'batch-x',batch_name:'试点',active_thesis_id:'current'})
  api.listTheses.mockResolvedValue([historical,{...historical,id:'current',review_batch:{...historical.review_batch,id:'batch-x'}}])
  const { w, router } = await dashboard()
  const btn=w.get('[data-action=create-thesis]')
  expect(btn.text()).toBe('继续编辑')
  expect(btn.attributes('disabled')).toBeUndefined()
  await btn.trigger('click'); await flushPromises()
  expect(router.currentRoute.value.path).toBe('/student/thesis/edit')
  expect(router.currentRoute.value.query.thesisId).toBe('current')
  expect(api.createThesis).not.toHaveBeenCalled()
})

it('does not offer editing an uneditable current paper or another batch draft', async () => {
  api.fetchEligibility.mockResolvedValue({eligible:false, status:'SUSPENDED', batch_status:'OPEN',
    batch_id:'old-batch', batch_name:'旧批次', active_thesis_id:'old-thesis'})
  api.listTheses.mockResolvedValue([{...historical, allowed_actions:['VIEW_THESIS']},
    {...historical,id:'other',review_batch:{...historical.review_batch,id:'other-batch'}}])
  const { w } = await dashboard()
  expect(w.find('[data-action=create-thesis]').exists()).toBe(false)
  expect(api.createThesis).not.toHaveBeenCalled()
})

it.each([false, true])('reveals the current batch paper outside the creation window without offering a duplicate (eligibility read failure %s)', async (offline) => {
  api.fetchEligibility.mockResolvedValue({
    eligible:true, batch_id:'old-batch', batch_name:'旧批次', active_thesis_id:'old-thesis',
  })
  api.listTheses.mockImplementation(async scope => scope === 'past_year' ? [] : [historical])
  const { w, router } = await dashboard()
  useAuthStore().user = { id:'student-two', role:'student', tenantId:'school', displayName:'学生' }
  await router.push({ query: { time_scope:'past_year' } })
  await flushPromises()
  expect(w.find('[data-action=create-thesis]').exists()).toBe(false)
  expect(w.text()).not.toContain('还没有论文记录')
  if (offline) api.fetchEligibility.mockRejectedValueOnce(new Error('offline'))
  await w.get('[data-action=reveal-current]').trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query.time_scope).toBe('all')
  expect(w.get('[role=dialog]').text()).toContain('旧论文')
  expect(api.createThesis).not.toHaveBeenCalled()
})

it('finds a same-title paper by batch and clears empty search results', async () => {
  api.fetchEligibility.mockResolvedValue({eligible:true, batch_id:'old-batch', batch_name:'旧批次'})
  api.listTheses.mockResolvedValue([historical, { ...historical, id:'other', batch_name:'秋季批次',
    review_batch: { id: 'other-batch', name:'秋季批次' } }])
  const { w } = await dashboard()
  await w.get('[data-search-theses]').setValue('秋季')
  expect(w.find('[data-time-scope]').exists()).toBe(true)
  expect(w.get('[data-thesis-id]').attributes('data-thesis-id')).toBe('other')
  expect(w.find('[data-thesis-id=old-thesis]').exists()).toBe(false)
  await w.get('[data-search-theses]').setValue('未命中')
  await w.get('[data-action=clear-filters]').trigger('click')
  expect(w.findAll('[data-thesis-id]')).toHaveLength(2)
})

it('opens a published result from its row even if another draft is selected', async () => {
  api.fetchEligibility.mockResolvedValue({eligible:true, batch_id:'old-batch', batch_name:'旧批次'})
  api.listTheses.mockResolvedValue([historical, { ...historical, id:'published', stage:'COMPLETED', allowed_actions:['VIEW_RESULT'] }])
  const { w, router } = await dashboard()
  await w.get('[data-thesis-id="published"] [data-action="view-result"]').trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.path).toBe('/student/results')
  expect(router.currentRoute.value.query.thesisId).toBe('published')
})

it('locates an existing submitted thesis without offering draft commands', async()=>{
  api.getThesis.mockResolvedValue({...historical,stage:'PREPARING',allowed_actions:[],
    current_version:{...historical.current_version,is_editable:false}})
  const w=await page()
  expect(w.text()).toContain('旧论文')
  expect(w.find('[data-action=save-draft]').exists()).toBe(false)
  expect(w.find('[data-action=open-submit-confirmation]').exists()).toBe(false)
})

it('puts the thesis grid before progress and preserves native keyboard actions inside a row', async () => {
  api.fetchEligibility.mockResolvedValue({ eligible: true, batch_id: 'old-batch', batch_name: '旧批次' })
  api.listTheses.mockResolvedValue([historical])
  const { w } = await dashboard()
  const key = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
  w.get('[data-action="edit-thesis"]').element.dispatchEvent(key)
  expect(key.defaultPrevented).toBe(false)
  expect(w.get('[role="grid"]').element.compareDocumentPosition(w.get('[data-selected-thesis]').element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  api.getThesis.mockResolvedValue(historical)
  const editor = await page()
  expect(editor.get('details summary').text()).toContain('旧批次')
  expect(editor.get('[data-file-purpose="EXPERT_REVIEW"]').text()).toContain('致谢')
})
