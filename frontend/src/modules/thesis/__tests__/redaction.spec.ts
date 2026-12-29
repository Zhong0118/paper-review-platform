import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import Preview from '../components/RedactionPreview.vue'

const api = vi.hoisted(() => ({ generateRedaction:vi.fn(), applyPdfTransform:vi.fn(), cancelPdfTransform:vi.fn() }))
vi.mock('@/api/pdfTransforms', () => api)
vi.mock('@/components/app/ManuscriptPage.vue', () => ({
  default: { name:'Reader', props:['source','page'], emits:['rendered'], template:'<div />' }
}))

it('previews only the selected report rows, requires a rendered result and cancels without changing the draft', async () => {
  HTMLDialogElement.prototype.showModal = function(){ this.open = true }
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
