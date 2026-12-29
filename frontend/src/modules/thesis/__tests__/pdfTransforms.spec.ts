import { createPinia, setActivePinia } from 'pinia'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { beforeEach, afterEach, it, expect, vi } from 'vitest'
const api = vi.hoisted(() => ({ generatePdfTransform:vi.fn(), applyPdfTransform:vi.fn(), cancelPdfTransform:vi.fn(), uploadTransformSource:vi.fn(), getFileContent:vi.fn() }))
vi.mock('@/api/pdfTransforms', () => api)
vi.mock('@/api/files', () => ({getFileContent:api.getFileContent}))
import Dialog from '@/components/app/PdfTransformDialog.vue'
import { useAuthStore } from '@/stores/auth'
enableAutoUnmount(afterEach)
const ready = {operation_id:'op',new_file_id:'new',source_version:'v1',page_count:2,status:'READY'}
beforeEach(() => {
  vi.resetAllMocks();setActivePinia(createPinia())
  HTMLDialogElement.prototype.showModal = function(){this.open=true}
  vi.stubGlobal('URL', Object.assign(URL, {createObjectURL:vi.fn(()=>'blob:pdf'),revokeObjectURL:vi.fn()}))
  api.generatePdfTransform.mockResolvedValue(ready)
  api.getFileContent.mockResolvedValue(new Blob(['pdf']))
  api.applyPdfTransform.mockResolvedValue({...ready,status:'APPLIED'})
})
afterEach(()=>vi.unstubAllGlobals())
function dialog(){return mount(Dialog,{props:{thesisId:'thesis',version:1,contentRevision:'a'.repeat(64),files:[{file_id:'source',purpose:'anonymous',filename:'paper.pdf'}]},attachTo:document.body})}
it('keeps inherited files out of the plan until a new source is uploaded for that purpose',async()=>{
 useAuthStore().accessToken='student-token'
 const w=mount(Dialog,{props:{thesisId:'thesis',version:3,contentRevision:'a'.repeat(64),files:[
  {file_id:'old',purpose:'anonymous',filename:'旧稿.pdf',requires_reupload_for_transform:true},
  {file_id:'original',purpose:'original',filename:'原稿.pdf',requires_reupload_for_transform:false},
 ]}})
 expect(w.text()).toContain('重新上传')
 expect(w.find('[data-pages]').exists()).toBe(false)
 expect(w.get('[data-generate-pdf]').attributes('disabled')).toBeDefined()
 await w.get('[data-pdf-purpose]').setValue('original')
 expect(w.get('.source').text()).toContain('原稿.pdf')
 await w.get('[data-pdf-purpose]').setValue('anonymous')
 api.uploadTransformSource.mockResolvedValueOnce('fresh')
 const input=w.get('[data-add-pdf]')
 const file=new File(['pdf'],'新稿.pdf',{type:'application/pdf'})
 Object.defineProperty(input.element,'files',{value:[file]})
 await input.trigger('change');await flushPromises()
 expect(api.uploadTransformSource).toHaveBeenCalledWith('thesis','anonymous',file)
 await w.get('[data-pages]').setValue('1')
 await w.get('[data-generate-pdf]').trigger('click');await flushPromises()
 expect(api.generatePdfTransform.mock.calls[0]?.[1].sources).toEqual([{file_id:'fresh',pages:[1]}])
 expect(api.applyPdfTransform).not.toHaveBeenCalled()
})
it('requires explicit preview then apply, preserving page order',async()=>{
 const w=dialog()
 await w.get('[data-pages]').setValue('2,1')
 await w.get('[data-generate-pdf]').trigger('click');await flushPromises()
 expect(api.generatePdfTransform.mock.calls[0]?.[1]).toEqual({expected_version:1,purpose:'anonymous',operation:'EXTRACT',sources:[{file_id:'source',pages:[2,1]}]})
 expect(api.applyPdfTransform).not.toHaveBeenCalled()
 expect(w.find('[data-pages]').exists()).toBe(false)
 expect(w.get('.product details').text()).toContain('提取页码 2,1')
 expect(w.get('iframe').attributes('src')).toBe('blob:pdf')
 await w.get('[data-apply-pdf]').trigger('click');await flushPromises()
 expect(api.applyPdfTransform).toHaveBeenCalledWith('op',1,'a'.repeat(64))
 expect(w.emitted('applied')).toHaveLength(1)
})
it('keeps split and delete selections distinct and retries preview without regenerating',async()=>{
 const w=dialog()
 expect(w.text()).toContain('每次生成一份 PDF')
 expect(w.text()).not.toContain('添加同用途 PDF')
 await w.get('[data-pages]').setValue('1-3')
 await w.get('[data-pdf-operation]').setValue('DELETE_PAGES')
 expect(w.get<HTMLInputElement>('[data-pages]').element.value).toBe('')
 await w.get('[data-pages]').setValue('4，6')
 api.getFileContent.mockRejectedValueOnce(new Error('读取失败'))
 await w.get('[data-generate-pdf]').trigger('click');await flushPromises()
 expect(api.generatePdfTransform.mock.calls[0]?.[1]).toMatchObject({
  operation:'DELETE_PAGES',sources:[{file_id:'source',pages:[4,6]}],
 })
 expect(w.get('[data-apply-pdf]').attributes('disabled')).toBeDefined()
 await w.get('[data-retry-preview]').trigger('click');await flushPromises()
 expect(w.get('iframe').attributes('src')).toBe('blob:pdf')
 expect(api.generatePdfTransform).toHaveBeenCalledTimes(1)
 expect(api.applyPdfTransform).not.toHaveBeenCalled()
})
it('keeps multiple sources in merge mode and sends them in the chosen order',async()=>{
 useAuthStore().accessToken='student-token'
 const w=dialog()
 await w.get('[data-pdf-operation]').setValue('MERGE')
 await w.get('[data-pages]').setValue('2,1')
 api.uploadTransformSource.mockResolvedValueOnce('second')
 const input=w.get('[data-add-pdf]')
 Object.defineProperty(input.element,'files',{value:[new File(['pdf'],'补充.pdf',{type:'application/pdf'})]})
 await input.trigger('change');await flushPromises()
 expect(w.get('option[value="EXTRACT"]').attributes('disabled')).toBeDefined()
 expect(w.get('option[value="DELETE_PAGES"]').attributes('disabled')).toBeDefined()
 await w.findAll('[data-pages]')[1]!.setValue('3-4')
 await w.findAll('[aria-label="上移来源"]')[1]!.trigger('click')
 await w.get('[data-generate-pdf]').trigger('click');await flushPromises()
 expect(api.generatePdfTransform.mock.calls[0]?.[1]).toMatchObject({
  operation:'MERGE',sources:[{file_id:'second',pages:[3,4]},{file_id:'source',pages:[2,1]}],
 })
})
it('rejects empty or duplicate page plans and retains an operation after apply conflict',async()=>{
 const w=dialog()
 await w.get('[data-pages]').setValue('1,1')
 await w.get('[data-generate-pdf]').trigger('click');await flushPromises()
 expect(api.generatePdfTransform).not.toHaveBeenCalled()
 expect(w.get('[role="alert"]').text()).toContain('页码')
 await w.get('[data-pages]').setValue('1-2')
 await w.get('[data-generate-pdf]').trigger('click');await flushPromises()
 api.applyPdfTransform.mockRejectedValue(new Error('材料已变化'))
 await w.get('[data-apply-pdf]').trigger('click');await flushPromises()
 expect(w.text()).toContain('材料已变化')
 expect(w.emitted('applied')).toBeUndefined()
})
it.each([404,503])('lets the student close locally if cancellation returns %s',async(status)=>{
 const w=dialog()
 await w.get('[data-pages]').setValue('1')
 await w.get('[data-generate-pdf]').trigger('click');await flushPromises()
 expect(w.find('iframe').exists()).toBe(true)
 api.cancelPdfTransform.mockRejectedValueOnce({response:{status}})
 await w.get('dialog').trigger('cancel');await flushPromises()
 expect(w.emitted('close')).toHaveLength(1)
 expect(w.find('iframe').exists()).toBe(false)
 expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:pdf')
 expect(api.applyPdfTransform).not.toHaveBeenCalled()
})
it('cleans preview on unmount and suppresses late responses',async()=>{
 let resolve!:(v:typeof ready)=>void
 api.generatePdfTransform.mockReturnValue(new Promise(r=>{resolve=r}))
 const w=dialog();await w.get('[data-pages]').setValue('1')
 await w.get('[data-generate-pdf]').trigger('click');w.unmount()
 resolve(ready);await flushPromises()
 expect(URL.createObjectURL).not.toHaveBeenCalled()
})
