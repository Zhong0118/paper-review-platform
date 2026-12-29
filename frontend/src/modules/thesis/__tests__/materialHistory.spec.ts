import { afterEach, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import MaterialCheckHistory from '../components/MaterialCheckHistory.vue'

const api = vi.hoisted(() => ({ listChecks:vi.fn(), downloadCheck:vi.fn() }))
vi.mock('@/api/materialChecks', () => api)
enableAutoUnmount(afterEach)
afterEach(() => { vi.resetAllMocks(); vi.restoreAllMocks() })

const record = { id:'check-a', created_at:'2026-12-01T12:00:00Z', title:'稿件甲', current:true,
  version_no:2, page_count:12, auto_conclusion:'PASS', title_status:'TITLE_NOT_FOUND', terms_version:2,
  format_issue_count:1, finding_count:1 }

it('loads on demand and downloads the exact record after retry, without presenting unsaved edits as checked', async () => {
  api.listChecks.mockRejectedValueOnce(new Error()).mockResolvedValue({total:1, items:[record]})
  api.downloadCheck.mockResolvedValue(undefined)
  const wrapper = mount(MaterialCheckHistory, {props:{thesisId:'a', invalidated:true}})
  expect(api.listChecks).not.toHaveBeenCalled()
  await wrapper.get('button').trigger('click')
  await flushPromises()
  await wrapper.get('[role=alert] button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('题名待核对')
  expect(wrapper.text()).toContain('格式提示 1 项')
  expect(wrapper.text()).not.toContain('当前稿')
  await wrapper.get('[data-download-check]').trigger('click')
  expect(api.downloadCheck).toHaveBeenCalledWith('a','check-a',expect.any(AbortSignal))
})

it('discards delayed history on change of paper and preserves unknown fields in old checks', async () => {
  let resolve!: (value:unknown)=>void
  api.listChecks.mockImplementationOnce(() => new Promise(r => {resolve=r}))
    .mockResolvedValue({total:1, items:[{...record,id:'old',current:false,title:'',format_issue_count:null}]})
  const wrapper = mount(MaterialCheckHistory,{props:{thesisId:'a'}})
  await wrapper.get('button').trigger('click')
  await wrapper.setProps({thesisId:'b'})
  resolve({total:1, items:[record]})
  await flushPromises()
  expect(wrapper.text()).not.toContain('稿件甲')
  expect(wrapper.text()).toContain('未记录题名')
  expect(wrapper.text()).not.toContain('格式提示')
})
