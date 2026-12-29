import { createPinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRouter, createMemoryHistory } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import type { ThesisDetail } from '@/api/theses'
const api = vi.hoisted(() => ({ getFileContent: vi.fn(), getSensitiveTerms: vi.fn(), saveSensitiveTerms: vi.fn() }))
vi.mock('@/api/files', () => ({ getFileContent: api.getFileContent }))
vi.mock('@/api/sensitiveChecks', () => api)
import Panel from '@/components/app/SensitiveFindingPanel.vue'
import Pane from '@/components/app/ManuscriptPage.vue'
import TermsPage from '@/modules/school/pages/SensitiveTermsPage.vue'
import { portalMenus } from '@/router/menus'
import { appRoutes } from '@/router/routes'

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.resetAllMocks(); setActivePinia(createPinia())
  api.getFileContent.mockImplementation(() => new Promise(() => {}))
})
afterEach(() => vi.unstubAllGlobals())
function detail(): ThesisDetail {
  return { id:'thesis-a',stage:'DRAFT',version:1,return_reason:null,allowed_actions:['EDIT_THESIS'],recent_events:[],
    current_version:{id:'version-a',title:'标题',abstract:'',keywords:[],discipline_code:'0812',discipline_name:'计算机',is_editable:true,files:[{file_id:'anonymous-a',filename:'anonymous.pdf',purpose:'anonymous'}]},
    anonymization:{auto_conclusion:'FAIL',manual_conclusion:null,stale:false,source_metadata:{file_id:'anonymous-a',thesis_version_id:'version-a',file_sha256:'hash',detector_version:'v3',terms_version:1,title_status:'TITLE_NOT_FOUND',uncertain:true,uncertain_pages:[3],page_count:3},findings:[
      {field:'student_name',location:'body',kind:'IDENTITY',source:'body',page_number:1,matched_text:'甲某',context:'第一页甲某',severity:'BLOCK'},
      {field:'supervisor_name',location:'body',kind:'IDENTITY',source:'body',page_number:2,matched_text:'乙某',context:'第二页乙某',severity:'BLOCK'},
      {field:'student_no',location:'metadata',kind:'IDENTITY',source:'metadata',page_number:null,matched_text:'20260001',context:'作者属性',severity:'BLOCK'},
    ]} }
}
it('groups physical pages, labels metadata and uncertainty, and previews only the bound file', async () => {
  const wrapper=mount(Panel,{props:{detail:detail()}})
  expect(wrapper.text()).toContain('PDF 物理页 1')
  expect(wrapper.text()).toContain('PDF 物理页 2')
  expect(wrapper.text()).toContain('文件元数据')
  expect(wrapper.text()).toContain('3')
  expect(wrapper.text()).toContain('前两页未找到登记标题')
  expect(wrapper.text()).not.toContain('自动替换')
  await wrapper.get('[data-preview-page="2"]').trigger('click'); await flushPromises()
  expect(api.getFileContent).toHaveBeenCalledWith('anonymous-a', expect.any(AbortSignal))
  expect(wrapper.getComponent(Pane).props()).toMatchObject({source:'anonymous-a', page:2, term:'乙某'})
  wrapper.getComponent(Pane).vm.$emit('loaded', 3)
  await flushPromises()
  await wrapper.get('button[aria-label="上一页"]').trigger('click')
  expect(wrapper.getComponent(Pane).props()).toMatchObject({page:1,term:''})
  await wrapper.get('[data-preview-page="1"]').trigger('click'); await flushPromises()
  expect(wrapper.getComponent(Pane).props()).toMatchObject({page:1,term:'甲某'})
  await wrapper.get('[data-uncertain-page="3"]').trigger('click')
  expect(wrapper.getComponent(Pane).props()).toMatchObject({page:3,term:''})
  expect(api.getFileContent).toHaveBeenCalledTimes(1)
  await wrapper.get('.pdf-preview').trigger('keydown', {key:'Escape'})
  expect(wrapper.findComponent(Pane).exists()).toBe(false)
  expect(api.getFileContent.mock.calls[0]![1].aborted).toBe(true)
})
it('selects reliable student body hits by their original report indexes, including school vocabulary', async () => {
  const paper = detail()
  const [first, second, meta] = paper.anonymization.findings
  paper.anonymization.findings = [meta!, second!, {...first!,page_number:3}, {...first!,kind:'SCHOOL_TERM'}]
  const w = mount(Panel,{props:{detail:paper,allowRedact:true}})
  expect(w.findAll('[data-redact-index]').map(el=>el.attributes('data-redact-index'))).toEqual(['3','1'])
  await w.get('[data-redact-index="3"]').setValue(true)
  await w.get('[data-redact-index="1"]').setValue(true)
  await w.get('[data-redact-preview]').trigger('click')
  expect(w.emitted('redact')).toEqual([[[3,1]]])
  await w.setProps({invalidated:true})
  expect(w.find('[data-redact-preview]').exists()).toBe(false)
  await w.setProps({invalidated:false})
  expect(w.get('[data-redact-preview]').attributes('disabled')).toBeDefined()
  const inherited = detail()
  inherited.current_version!.files[0]!.requires_reupload_for_transform = true
  await w.setProps({detail:inherited})
  expect(w.find('[data-redact-index]').exists()).toBe(false)
  expect(w.text()).toContain('重新上传并检测')
  await w.setProps({school:true,detail:paper})
  expect(w.find('[data-redact-index]').exists()).toBe(false)
})
it('hides old excerpts and preview after a changed file or dirty form',async()=>{
 const wrapper=mount(Panel,{props:{detail:detail()}})
 await wrapper.get('[data-preview-page="1"]').trigger('click');await flushPromises()
 await wrapper.setProps({invalidated:true})
 expect(wrapper.find('[data-uncertain-page]').exists()).toBe(false)
 expect(wrapper.text()).not.toContain('第一页甲某')
 expect(wrapper.text()).toContain('检测依据已变化')
 expect(wrapper.findComponent(Pane).exists()).toBe(false)
 expect(api.getFileContent.mock.calls[0]![1].aborted).toBe(true)
 await wrapper.setProps({invalidated:false,detail:{...detail(),current_version:{...detail().current_version!,files:[{file_id:'new-file',filename:'new.pdf',purpose:'anonymous'}]}}})
 expect(wrapper.find('[data-preview-page]').exists()).toBe(false)
})
it('discards an in-flight preview after logout or selection change',async()=>{
 let resolve!:(blob:Blob)=>void
 api.getFileContent.mockReturnValue(new Promise<Blob>(r=>{resolve=r}))
 const wrapper=mount(Panel,{props:{detail:detail()}})
 await wrapper.get('[data-preview-page="1"]').trigger('click')
 await wrapper.setProps({detail:{...detail(),id:'other-thesis'}})
 resolve(new Blob(['old']));await flushPromises()
 expect(wrapper.findComponent(Pane).exists()).toBe(false)
 expect(api.getFileContent.mock.calls[0]![1].aborted).toBe(true)
})
it('displays an empty or historical unbound report honestly',()=>{
 const wrapper=mount(Panel,{props:{detail:{...detail(),anonymization:{auto_conclusion:null,manual_conclusion:null,findings:[]}}}})
 expect(wrapper.text()).toContain('尚无当前材料检测报告')
 expect(wrapper.find('[data-preview-page]').exists()).toBe(false)
})
async function termsPage(){
 const router=createRouter({history:createMemoryHistory(),routes:[{path:'/',component:TermsPage}]})
 await router.push('/');await router.isReady()
 const wrapper=mount(TermsPage,{global:{plugins:[router],stubs:{PortalLayout:{template:'<div><slot/></div>'}}}})
 await flushPromises();return wrapper
}
it('edits school literal terms with defaults, expected version and explicit conflict recovery',async()=>{
 api.getSensitiveTerms.mockResolvedValue({version:2,terms:[]})
 const wrapper=await termsPage()
 expect(wrapper.text()).toContain('没有内置官方敏感词库')
 await wrapper.get('[data-add-term]').trigger('click')
 await wrapper.get('[data-term-text]').setValue('待核词')
 api.saveSensitiveTerms.mockRejectedValue(new Error('词表已变化，请刷新后再保存'))
 await wrapper.get('[data-save-terms]').trigger('click');await flushPromises()
 expect(api.saveSensitiveTerms).toHaveBeenCalledWith({expected_version:2,terms:[{text:'待核词',severity:'WARN',description:''}]})
 expect((wrapper.get('[data-term-text]').element as HTMLInputElement).value).toBe('待核词')
 expect(wrapper.text()).toContain('词表已变化')
 api.getSensitiveTerms.mockResolvedValue({version:3,terms:[{text:'新配置',severity:'BLOCK',description:'本校规则'}]})
 const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
 await wrapper.get('[data-reload-terms]').trigger('click');await flushPromises()
 expect((wrapper.get('[data-term-text]').element as HTMLInputElement).value).toBe('待核词')
 await wrapper.get('[data-reload-terms]').trigger('click');await flushPromises()
 confirm.mockRestore()
 expect((wrapper.get('[data-term-text]').element as HTMLInputElement).value).toBe('新配置')
})
it('filters by description and level, removes the intended term and still saves hidden rows',async()=>{
 const terms = [
   {text:'甲校',severity:'WARN',description:'单位'},
   {text:'乙校',severity:'BLOCK',description:'单位'},
   {text:'丙校',severity:'BLOCK',description:'标记'},
 ]
 api.getSensitiveTerms.mockResolvedValue({version:4,terms})
 api.saveSensitiveTerms.mockResolvedValue({version:5,terms:[terms[0],terms[2]]})
 const w = await termsPage()
 await w.get('input[type=search]').setValue('单位')
 await w.get('[data-filter-severity]').setValue('BLOCK')
 expect(w.findAll('[data-term-text]')).toHaveLength(1)
 await w.get('[aria-label="删除词条 2"]').trigger('click')
 await w.get('[data-save-terms]').trigger('click'); await flushPromises()
 expect(api.saveSensitiveTerms).toHaveBeenCalledExactlyOnceWith({expected_version:4,terms:[terms[0],terms[2]]})
})
it('validates duplicates and whitespace before writing',async()=>{
 api.getSensitiveTerms.mockResolvedValue({version:0,terms:[]})
 const wrapper=await termsPage()
 for(let i=0;i<2;i++){await wrapper.get('[data-add-term]').trigger('click');await wrapper.findAll('[data-term-text]')[i]!.setValue('同一个词')}
 await wrapper.get('[data-save-terms]').trigger('click');await flushPromises()
 expect(api.saveSensitiveTerms).not.toHaveBeenCalled()
 expect(wrapper.text()).toContain('不能重复')
})
it('saves PDF rules and terms together, then explicitly clears only the format rules', async () => {
 const terms = [{text:'校名',severity:'BLOCK',description:''}]
 const rules = {min_pages:8,max_pages:100,require_a4:true,required_texts:['中文摘要','参考文献']}
 api.getSensitiveTerms.mockResolvedValue({version:6,terms})
 api.saveSensitiveTerms.mockResolvedValueOnce({version:7,terms,format_rules:rules}).mockResolvedValueOnce({version:8,terms})
 const w=await termsPage()
 await w.get('[data-format-min]').setValue('8')
 await w.get('[data-format-max]').setValue('100')
 await w.get('[data-format-a4]').setValue(true)
 await w.get('[data-format-texts]').setValue(' 中文摘要 \n\n参考文献')
 await w.get('[data-save-terms]').trigger('click'); await flushPromises()
 expect(api.saveSensitiveTerms).toHaveBeenCalledWith({expected_version:6,terms,format_rules:rules})
 expect(w.get('[data-save-terms]').attributes('disabled')).toBeDefined()
 expect(w.get('[data-format-summary]').text()).toContain('8–100 页')
 await w.get('[data-clear-format]').trigger('click')
 await w.get('[data-save-terms]').trigger('click'); await flushPromises()
 expect(api.saveSensitiveTerms).toHaveBeenLastCalledWith({expected_version:7,terms,
  format_rules:{min_pages:null,max_pages:null,require_a4:false,required_texts:[]}})
 expect(w.get('[data-format-summary]').text()).toContain('未设置')
})
it('validates format rules, keeps edits after a conflict and protects them on reload', async () => {
 api.getSensitiveTerms.mockResolvedValue({version:2,terms:[],format_rules:{min_pages:6,max_pages:null,require_a4:true,required_texts:['摘要']}})
 const w=await termsPage()
 await w.get('[data-format-max]').setValue('5')
 await w.get('[data-save-terms]').trigger('click')
 expect(w.get('[role=alert]').text()).toContain('最少页数')
 await w.get('[data-format-max]').setValue('9')
 await w.get('[data-format-texts]').setValue('摘要\n摘 要')
 await w.get('[data-save-terms]').trigger('click')
 expect(w.get('[role=alert]').text()).toContain('重复')
 expect(api.saveSensitiveTerms).not.toHaveBeenCalled()
 await w.get('[data-format-texts]').setValue('英文摘要')
 api.saveSensitiveTerms.mockRejectedValueOnce(new Error('规则已更新'))
 await w.get('[data-save-terms]').trigger('click'); await flushPromises()
 expect(w.get('[role=alert]').text()).toContain('规则已更新')
 const confirm = vi.spyOn(window,'confirm').mockReturnValueOnce(false)
 await w.get('[data-reload-terms]').trigger('click')
 expect(w.get<HTMLTextAreaElement>('[data-format-texts]').element.value).toBe('英文摘要')
 confirm.mockRestore()
})
it('separates format hints from anonymity, opens the affected page, and hides stale results', async () => {
 const paper = detail()
 paper.anonymization.auto_conclusion = 'PASS'
 paper.anonymization.findings = []
 paper.anonymization.source_metadata!.format_check = {
  rules:{min_pages:null,max_pages:null,require_a4:true,required_texts:['摘要']},
  issues:[{kind:'PAPER_SIZE',message:'非 A4 纸张',pages:[2],uncertain:false},
    {kind:'REQUIRED_TEXT',message:'请核对摘要',pages:[],uncertain:true}],
 }
 const w=mount(Panel,{props:{detail:paper,school:true,externalReader:true}})
 expect(w.text()).toContain('未发现阻断项')
 expect(w.get('[data-format-check]').text()).toContain('2 项提示')
 expect(w.get('[data-format-check]').text()).toContain('请核对摘要')
 await w.get('[data-format-page="2"]').trigger('click')
 expect(w.emitted('locate')).toEqual([[2,'']])
 await w.setProps({invalidated:true})
 expect(w.find('[data-format-check]').exists()).toBe(false)
})
it('distinguishes an older report from a report with no configured format requirements', async () => {
 const w=mount(Panel,{props:{detail:detail()}})
 expect(w.text()).toContain('未检查 PDF 格式')
 const paper=detail()
 paper.anonymization.source_metadata!.format_check = {
  rules:{min_pages:null,max_pages:null,require_a4:false,required_texts:[]},issues:[],
 }
 await w.setProps({detail:paper})
 expect(w.text()).not.toContain('未检查 PDF 格式')
 expect(w.find('[data-format-check]').exists()).toBe(false)
})
it('exposes vocabulary configuration only to the school real menu and route',()=>{
 expect(portalMenus('school_reviewer',false).some(x=>x.path==='/school/sensitive-terms')).toBe(true)
 for(const role of ['student','expert','platform_reviewer','system_admin','supervisor'] as const)
   expect(portalMenus(role,false).some(x=>x.path==='/school/sensitive-terms')).toBe(false)
 expect(appRoutes.find(x=>x.path==='/school/sensitive-terms')?.meta?.roleCodes).toEqual(['school_reviewer'])
})

it('moves between individual hits including two on the same physical page without re-fetching the file', async () => {
  const data = detail()
  data.anonymization.findings.splice(1,0,{...data.anonymization.findings[0]!,matched_text:'同页第二处'})
  const w = mount(Panel,{props:{detail:data,school:true}})
  await w.get('[data-open-hit="0"]').trigger('click'); await flushPromises()
  expect(w.get('[data-prev-hit]').attributes('disabled')).toBeDefined()
  await w.get('[data-next-hit]').trigger('click')
  expect(w.get('.pdf-preview').text()).toContain('同页第二处')
  expect(w.getComponent(Pane).props()).toMatchObject({page:1,term:'同页第二处'})
  await w.get('[data-next-hit]').trigger('click')
  expect(w.getComponent(Pane).props()).toMatchObject({page:2,term:'乙某'})
  expect(w.get('[data-next-hit]').attributes('disabled')).toBeDefined()
  expect(api.getFileContent).toHaveBeenCalledTimes(1)
})

it('lets school read both bound PDFs without findings and keeps report locations anonymous', async () => {
  const paper = detail()
  paper.current_version!.files.push({ file_id: 'original-a', filename: 'source.pdf', purpose: 'original' })
  paper.anonymization.findings = []
  const wrapper = mount(Panel, { props: { school: true, detail: paper } })
  expect(wrapper.find('[data-run-sensitive]').exists()).toBe(false)
  await wrapper.get('[data-preview-original]').trigger('click')
  await flushPromises()
  expect(api.getFileContent).toHaveBeenCalledWith('original-a', expect.any(AbortSignal))
  expect(wrapper.getComponent(Pane).props('label')).toContain('原稿')
  expect(wrapper.find('[data-next-hit]').exists()).toBe(false)
  await wrapper.get('[data-preview-anonymous]').trigger('click')
  await flushPromises()
  expect(api.getFileContent.mock.calls[0]![1].aborted).toBe(true)
  expect(api.getFileContent).toHaveBeenLastCalledWith('anonymous-a', expect.any(AbortSignal))
  await wrapper.setProps({ school: false })
  expect(wrapper.find('[data-preview-original]').exists()).toBe(false)
  expect(wrapper.findComponent(Pane).exists()).toBe(false)
})

it('magnifies the active hit, keeps that size for the next one and hides the control elsewhere', async () => {
  const w = mount(Panel,{props:{detail:detail()}})
  await w.get('[data-open-hit="0"]').trigger('click'); await flushPromises()
  const pane = () => w.getComponent(Pane)
  pane().vm.$emit('loaded', 3); pane().vm.$emit('fit', 37); await flushPromises()
  expect(pane().props()).toMatchObject({page:1,zoom:0,fitWidth:true})
  await w.get('[data-zoom-hit]').trigger('click')
  expect(pane().props()).toMatchObject({page:1,zoom:150,term:'甲某'})
  await w.get('[data-next-hit]').trigger('click')
  expect(pane().props()).toMatchObject({page:2,zoom:150,term:'乙某'})
  await w.findAll('button').find(b=>b.text()==='适宽')!.trigger('click')
  expect(pane().props()).toMatchObject({page:2,zoom:0,fitWidth:true,term:'乙某'})
  await w.get('[data-uncertain-page="3"]').trigger('click')
  expect(w.find('[data-zoom-hit]').exists()).toBe(false)
})

it('keeps the physical page when the open preview switches between the two bound PDFs', async () => {
  const paper = detail()
  paper.current_version!.files.push({ file_id: 'original-a', filename: 'source.pdf', purpose: 'original' })
  const w = mount(Panel, { props: { school: true, detail: paper } })
  await w.get('[data-open-hit="1"]').trigger('click'); await flushPromises()
  await w.get('[data-preview-original]').trigger('click'); await flushPromises()
  expect(w.getComponent(Pane).props()).toMatchObject({ source: 'original-a', page: 2, term: '' })
  expect(w.find('[data-zoom-hit]').exists()).toBe(false)
  await w.get('[data-preview-anonymous]').trigger('click'); await flushPromises()
  expect(w.getComponent(Pane).props()).toMatchObject({ source: 'anonymous-a', page: 2 })
})

it('marks the matched word inside its excerpt without changing the quoted text', () => {
  const w = mount(Panel,{props:{detail:detail()}})
  const context = w.get('.finding-group .context')
  expect(context.element.textContent).toBe('第一页甲某')
  expect(context.get('mark').text()).toBe('甲某')
})
