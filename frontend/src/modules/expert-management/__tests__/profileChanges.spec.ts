import { createPinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ myExpertProfile: vi.fn(), proposeProfileChange: vi.fn() }))
vi.mock('@/api/expertOperations', () => api)

import MyExpertProfilePage from '../pages/MyExpertProfilePage.vue'

it('resubmits a returned profile and keeps approved tags visible while pending', async () => {
  const current = { discipline_codes: ['0812'], secondary_disciplines: [], keywords: ['盲审'], research_directions: [] }
  const profile = { current, version: 1, qualification_status: 'APPROVED', service_status: 'AVAILABLE',
    disciplines: [{code:'0812', name:'计算机科学与技术'}] }
  const change = { id: 'change', base_version: 1, proposed: {...current, keywords:['信息']}, created_at:'2026-12-20T00:00:00Z' }
  api.myExpertProfile.mockResolvedValueOnce({...profile, latest_change: {...change, status:'REJECTED', reason:'请细化关键词'}})
    .mockResolvedValueOnce({...profile, latest_change: {...change, proposed:{...current,keywords:['信息检索']}, status:'PENDING'}})
  const wrapper = mount(MyExpertProfilePage, {global:{plugins:[createPinia()], stubs:{PortalLayout:{template:'<main><slot/></main>'}}}})
  await flushPromises()
  expect(wrapper.text()).toContain('请细化关键词')
  await wrapper.get('[data-edit-profile]').trigger('click')
  await wrapper.get('[aria-label="关键词 1"]').setValue('信息检索')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(api.proposeProfileChange).toHaveBeenCalledWith({...current, keywords:['信息检索'], version:1}, expect.any(String))
  expect(wrapper.text()).toContain('盲审')
  expect(wrapper.text()).toContain('信息检索')
  expect(wrapper.text()).toContain('待审核')
  expect(wrapper.find('[data-edit-profile]').exists()).toBe(false)
})
