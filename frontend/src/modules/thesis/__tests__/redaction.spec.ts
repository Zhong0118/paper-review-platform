import { createPinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Preview from '../components/RedactionPreview.vue'
import EditPage from '../pages/ThesisEditPage.vue'

const api = vi.hoisted(() => ({ generateRedaction:vi.fn(), applyPdfTransform:vi.fn(), cancelPdfTransform:vi.fn() }))
const draftApi = vi.hoisted(() => ({
  getThesis:vi.fn(), createThesis:vi.fn(), patchThesis:vi.fn(), submitThesis:vi.fn(),
  checkSensitiveThesis:vi.fn(), getMyDisciplines:vi.fn(), studentPrograms:vi.fn(),
}))
vi.mock('@/api/pdfTransforms', () => api)
vi.mock('@/api/theses', () => draftApi)
vi.mock('@/api/sensitiveChecks', () => draftApi)
vi.mock('@/api/catalogs', () => draftApi)
vi.mock('@/api/schoolPrograms', () => draftApi)
const highlight = vi.hoisted(() => vi.fn())
vi.mock('@/components/app/ManuscriptPage.vue', () => ({
  default: { name:'Reader', props:['source','page','zoom','term'], emits:['rendered','fit'], methods:{ highlight }, template:'<div />' }
}))

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.resetAllMocks()
  HTMLDialogElement.prototype.showModal = function(){ this.open = true }
})
afterEach(() => vi.unstubAllEnvs())

it('previews only the selected report rows, requires a rendered result and cancels without changing the draft', async () => {
  const operation = {operation_id:'op',new_file_id:'new',page_count:2,status:'READY'}
  api.generateRedaction.mockResolvedValue(operation)
  api.applyPdfTransform.mockResolvedValue({...operation,status:'APPLIED'})
  const props = {
    thesisId:'id', version:1, contentRevision:'a'.repeat(64), fileId:'anon', reportId:'report',
    items:[{ index:3, page:2, term:'校内机构' }]
  }
  const w = mount(Preview,{props})
  await flushPromises()
  expect(api.generateRedaction).toHaveBeenCalledWith('id',{
    expected_version:1, file_id:'anon', report_id:'report', finding_indexes:[3],
  },expect.any(String))
  const reader = w.getComponent({name:'Reader'})
  expect(reader.props()).toMatchObject({source:'new',page:2})
  expect(w.get('[data-apply-redaction]').attributes('disabled')).toBeDefined()
  reader.vm.$emit('rendered',2)
  await flushPromises()
  expect(w.get('[data-apply-redaction]').attributes('disabled')).toBeUndefined()
  await w.get('[data-cancel-redaction]').trigger('click')
  expect(api.cancelPdfTransform).toHaveBeenCalledWith('op',1)
  expect(api.applyPdfTransform).not.toHaveBeenCalled()
  w.unmount()
})

it('magnifies the asterisks on replacement pages and waits for the new render', async () => {
  api.generateRedaction.mockResolvedValue({ operation_id:'op', new_file_id:'new', page_count:2, status:'READY' })
  const w = mount(Preview, { props:{
    thesisId:'id', version:1, contentRevision:'base', fileId:'anon', reportId:'report',
    items:[{ index:0, page:1, term:'海岳大学' }],
  } })
  await flushPromises()
  const reader = w.getComponent({name:'Reader'})
  reader.vm.$emit('fit',37)
  reader.vm.$emit('rendered',1)
  await flushPromises()
  expect(reader.props()).toMatchObject({zoom:0,term:'****'})
  expect(w.get('[data-apply-redaction]').attributes('disabled')).toBeUndefined()
  await w.get('[data-zoom-hit]').trigger('click')
  await flushPromises()
  expect(reader.props('zoom')).toBe(150)
  expect(highlight).toHaveBeenCalledOnce()
  expect(w.get('[data-apply-redaction]').attributes('disabled')).toBeDefined()
  reader.vm.$emit('rendered',1)
  await flushPromises()
  expect(w.get('[data-apply-redaction]').attributes('disabled')).toBeUndefined()
  await w.get('[aria-label="下一页"]').trigger('click')
  expect(w.find('[data-zoom-hit]').exists()).toBe(false)
})

describe('priority between previewing replacements and submitting', () => {
  const files = [
    { file_id:'source', purpose:'original', filename:'原稿.pdf' },
    { file_id:'anon', purpose:'anonymous', filename:'匿名稿.pdf' },
  ]
  const hit = (page_number: number) => ({
    kind:'SCHOOL_TERM', source:'body', location:'body', page_number, matched_text:'海岳大学', context:'海岳大学实验室', severity:'BLOCK',
  })
  const draft = {
    id:'draft', stage:'DRAFT', version:1, return_reason:null, allowed_actions:['EDIT_THESIS','SUBMIT_THESIS'], recent_events:[],
    draft_eligibility_status:'ELIGIBLE',
    current_version:{ id:'v1', content_revision:'base', title:'题名', abstract:'摘要', discipline_code:'0812',
      discipline_name:'计算机科学与技术', keywords:['盲审'], is_editable:true, files },
    anonymization:{ report_id:'report', auto_conclusion:'FAIL', manual_conclusion:null, stale:false, findings:[hit(1),hit(2)],
      source_metadata:{ file_id:'anon', thesis_version_id:'v1', terms_version:1, uncertain:false, uncertain_pages:[], page_count:2 } },
  }
  async function editPage() {
    vi.stubEnv('VITE_DEMO_MODE','false')
    draftApi.getThesis.mockResolvedValue(draft)
    draftApi.getMyDisciplines.mockResolvedValue([{ code:'0812', name:'计算机科学与技术' }])
    draftApi.studentPrograms.mockResolvedValue({ catalog_id:null, items:[] })
    draftApi.submitThesis.mockResolvedValue({})
    const router = createRouter({ history:createMemoryHistory(), routes:[
      { path:'/student/thesis/edit', component:EditPage },
      { path:'/student/dashboard', component:{ template:'<div>工作台</div>' } },
    ] })
    await router.push('/student/thesis/edit?thesisId=draft')
    const w = mount(RouterView, { attachTo:document.body, global:{
      plugins:[createPinia(),router], stubs:{ PortalLayout:{ template:'<div><slot/><slot name="modal"/></div>' } },
    } })
    await flushPromises()
    const submit = () => w.get('[data-action=open-submit-confirmation]')
    return { w, router, submit, preview:() => w.get('[data-redact-preview]'),
      select:(index: number, checked = true) => w.get(`[data-redact-index="${index}"]`).setValue(checked) }
  }

  it('promotes the counted preview and demotes submit until the last finding is unchecked', async () => {
    const { w, submit, preview, select } = await editPage()
    expect(submit().classes()).toContain('button--primary')
    expect(preview().attributes('disabled')).toBeDefined()
    expect(w.find('[data-clear-redact]').exists()).toBe(false)
    await select(0)
    await select(1)
    expect(preview().text()).toBe('预览替换（2）')
    expect(preview().attributes('disabled')).toBeUndefined()
    expect(w.get('.redact-tools').classes()).toContain('active')
    expect(submit().classes()).toContain('button--secondary')
    expect(submit().classes()).not.toContain('button--primary')
    await select(0,false)
    expect(preview().text()).toBe('预览替换（1）')
    expect(submit().classes()).not.toContain('button--primary')
    await select(1,false)
    expect(w.get('.redact-tools').classes()).not.toContain('active')
    expect(submit().classes()).toContain('button--primary')
  })

  it('clears every selection at once and returns focus to the findings', async () => {
    const { w, submit, select } = await editPage()
    await select(1)
    await select(0)
    await w.get('[data-clear-redact]').trigger('click')
    await flushPromises()
    expect(w.findAll<HTMLInputElement>('[data-redact-index]').some(box => box.element.checked)).toBe(false)
    expect(submit().classes()).toContain('button--primary')
    expect(document.activeElement).toBe(w.get('[data-redact-index="1"]').element)
  })

  it('still submits false positives without replacing them', async () => {
    const { w, router, submit, select } = await editPage()
    await select(0)
    expect(submit().attributes('disabled')).toBeUndefined()
    await submit().trigger('click'); await flushPromises()
    await w.get('[data-action=confirm-submit]').trigger('click'); await flushPromises()
    expect(draftApi.submitThesis).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.path).toBe('/student/dashboard')
    expect(api.generateRedaction).not.toHaveBeenCalled()
  })

  it('preserves selections when cancelling so the student can revise the preview', async () => {
    api.generateRedaction.mockResolvedValue({ operation_id:'op', new_file_id:'new', page_count:2, status:'READY' })
    api.cancelPdfTransform.mockResolvedValue({})
    const { w, submit, preview, select } = await editPage()
    await select(0)
    await select(1)
    await preview().trigger('click'); await flushPromises()
    expect(api.generateRedaction).toHaveBeenCalledWith('draft',expect.objectContaining({ finding_indexes:[0,1] }),expect.any(String))
    expect(submit().classes()).not.toContain('button--primary')
    await w.get('[data-cancel-redaction]').trigger('click'); await flushPromises()
    expect(w.find('[data-cancel-redaction]').exists()).toBe(false)
    expect(submit().classes()).toContain('button--secondary')
    expect(preview().text()).toBe('预览替换（2）')
    await select(0,false)
    await preview().trigger('click'); await flushPromises()
    expect(api.generateRedaction).toHaveBeenLastCalledWith('draft',expect.objectContaining({ finding_indexes:[1] }),expect.any(String))
    expect(api.applyPdfTransform).not.toHaveBeenCalled()
  })

  it('restores submit once the replacement is applied and rechecked', async () => {
    api.generateRedaction.mockResolvedValue({ operation_id:'op', new_file_id:'new', page_count:2, status:'READY' })
    api.applyPdfTransform.mockResolvedValue({ operation_id:'op', new_file_id:'new', page_count:2, status:'APPLIED' })
    const { w, submit, preview, select } = await editPage()
    await select(0)
    await preview().trigger('click'); await flushPromises()
    const clean = { ...draft.anonymization, auto_conclusion:'PASS', findings:[], source_metadata:{ ...draft.anonymization.source_metadata, file_id:'new' } }
    draftApi.getThesis.mockResolvedValue({ ...draft, current_version:{ ...draft.current_version, files:[files[0],{ ...files[1],file_id:'new' }] } })
    draftApi.checkSensitiveThesis.mockResolvedValue(clean)
    w.getComponent({ name:'Reader' }).vm.$emit('rendered',1); await flushPromises()
    await w.get('[data-apply-redaction]').trigger('click'); await flushPromises()
    expect(w.text()).toContain('匿名版已替换并复检')
    expect(w.find('[data-redact-index]').exists()).toBe(false)
    expect(submit().classes()).toContain('button--primary')
  })
})
