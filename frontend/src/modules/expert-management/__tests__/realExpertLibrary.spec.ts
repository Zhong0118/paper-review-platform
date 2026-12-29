import { createPinia } from 'pinia'
import { routerKey } from 'vue-router'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  listExperts: vi.fn(), expertOptions: vi.fn(), createExpert: vi.fn(), updateExpert: vi.fn(),
  reviewQualification: vi.fn(), setServiceStatus: vi.fn(), replaceConflicts: vi.fn(), reviewProfileChange: vi.fn(),
}))
vi.mock('@/api/expertOperations', () => api)

import RealExpertLibraryPage from '../pages/RealExpertLibraryPage.vue'

const expert = {
  id: 'expert-1', user_id: 'user-1', username: 'expert.one', display_name: '周教授',
  account_status: 'ACTIVE', unit: '甲大学', title: '教授', discipline_codes: ['0812'],
  qualification_status: 'PENDING', service_status: 'AVAILABLE', version: 1,
  conflicts: [{ kind: 'TENANT_ID', value: 'school-1' }],
}
const push = vi.fn()

async function page(attachTo?: HTMLElement, query = {}) {
  const wrapper = mount(RealExpertLibraryPage, {
    attachTo,
    global: { plugins: [createPinia()], provide: { [routerKey]: { push, currentRoute: {value: {query}} } }, stubs: { PortalLayout: { template: '<div><slot/><slot name="modal"/></div>' } } },
  })
  await flushPromises()
  return wrapper
}

async function fillExpert(wrapper: Awaited<ReturnType<typeof page>>, username: string) {
  await wrapper.get('[data-action=create-expert]').trigger('click')
  for (const [field, value] of Object.entries({ username, display_name:'新专家', initial_password:'long-password-1', unit:'乙大学', title:'教授' })) {
    await wrapper.get(`[data-field="${field}"]`).setValue(value)
  }
  await wrapper.get('[data-field=discipline_codes] input[type="checkbox"][value="0812"]').setValue(true)
}

beforeEach(() => {
  vi.resetAllMocks()
  api.listExperts.mockResolvedValue([expert])
  api.expertOptions.mockResolvedValue({ schools: [{ id: 'school-1', name: '甲校', status: 'ACTIVE' }], disciplines: [{ code: '0812', name: '计算机' }] })
})

describe('real expert library', () => {
  it('compares a pending request to live tags and allows only return after a concurrent edit', async () => {
    const proposed = {discipline_codes:['0812'], secondary_disciplines:[], keywords:['盲审'], research_directions:['图模型']}
    api.listExperts.mockResolvedValue([{...expert, version:2, keywords:['计算'], research_directions:[],
      secondary_disciplines:[], pending_change:{id:'proposal', base_version:1, proposed, created_at:'2026-12-20T00:00:00Z'}}])
    const w = await page()
    await w.get('[data-review-change]').trigger('click')
    const dialog = w.get('[role=dialog]')
    expect(dialog.text()).toContain('计算')
    expect(dialog.text()).toContain('盲审')
    expect(dialog.findAll('del').map(item => item.text())).toEqual(['计算'])
    expect(dialog.findAll('ins').map(item => item.text())).toEqual(['图模型', '盲审'])
    expect(dialog.get('[data-review-approve]').attributes('disabled')).toBeDefined()
    await dialog.get('textarea').setValue('请按新资料核对')
    await dialog.get('[data-review-return]').trigger('click')
    await flushPromises()
    expect(api.reviewProfileChange).toHaveBeenCalledWith('proposal',
      {version:2,status:'REJECTED',reason:'请按新资料核对'}, expect.any(String))
  })

  it('loads persisted fields and resolves conflict school ids to names without demo fields', async () => {
    const wrapper = await page()
    expect(wrapper.text()).toContain('周教授')
    expect(wrapper.find('.expert-detail').exists()).toBe(false)
    await wrapper.get('[data-expert-id] [aria-expanded]').trigger('click')
    expect(wrapper.text()).toContain('甲校')
    expect(wrapper.text()).not.toContain('费用标准')
    expect(wrapper.text()).not.toContain('接单率')
  })

  it('changes a school without splitting an existing supervisor name or showing internal identifiers', async () => {
    const supervisor = { kind: 'SUPERVISOR_NAME', value: 'Smith, Jane' }
    api.listExperts.mockResolvedValue([{ ...expert, conflicts:[supervisor] }])
    api.expertOptions.mockResolvedValue({ schools: [
      { id: 'school-1', name: '甲校', code: 'demo-a', status: 'ACTIVE' },
      { id: 'school-2', name: '甲校', code: 'demo-b', status: 'ACTIVE' },
    ], disciplines: [] })
    const w = await page()
    await w.get('[data-expert-id] [aria-expanded]').trigger('click')
    await w.findAll('button').find(b => b.text() === '编辑回避')!.trigger('click')
    const school = w.get('[role=dialog] input[type=checkbox][value="school-2"]')
    await school.setValue(true)
    const labels = w.get('[role=dialog]').text()
    await w.get('[data-action=save-expert]').trigger('click')
    expect(api.replaceConflicts).toHaveBeenCalledWith(expert.id, {
      version:1, items:[{kind:'TENANT_ID', value:'school-2'}, supervisor],
    })
    expect(labels).toContain('甲校 · demo-b')
    expect(labels).not.toContain('school-')
  })

  it('adds a keyword without splitting the punctuation of imported labels', async () => {
    const original = '数据挖掘；机器学习'
    api.listExperts.mockResolvedValue([{ ...expert, keywords:[original] }])
    const w = await page()
    await w.get('[data-expert-id] [aria-expanded]').trigger('click')
    await w.findAll('button').find(b => b.text() === '编辑资料')!.trigger('click')
    await w.findAll('button').find(b => b.text() === '添加关键词')!.trigger('click')
    await w.get('[aria-label="关键词 2"]').setValue('大数据')
    await w.get('[data-action=save-expert]').trigger('click')
    expect(api.updateExpert).toHaveBeenCalledWith(expert.id, expect.objectContaining({
      keywords: [original, '大数据'],
    }))
  })

  it('filters the loaded directory without fetching again and names the account in the dialog', async () => {
    api.listExperts.mockResolvedValue([expert, { ...expert, id:'expert-2', username:'expert.two', display_name:'徐教授', qualification_status:'APPROVED', service_status:'UNAVAILABLE' }])
    const w = await page()
    await w.get('input[type=search]').setValue('EXPERT.TWO')
    expect(w.findAll('[data-expert-id]')).toHaveLength(1)
    await w.get('[data-filter=qualification]').setValue('PENDING')
    expect(w.findAll('[data-expert-id]')).toHaveLength(0)
    await w.get('input[type=search]').setValue('甲大学')
    await w.get('[data-filter=service-status]').setValue('AVAILABLE')
    expect(w.get('[data-expert-id]').attributes('data-expert-id')).toBe('expert-1')
    expect(api.listExperts).toHaveBeenCalledTimes(1)
    await w.get('[data-action=pause-expert]').trigger('click')
    expect(w.get('[role=dialog]').text()).toContain('expert.one')
    await w.get('[role=dialog]').trigger('keydown.esc')
    expect(w.find('[role=dialog]').exists()).toBe(false)
  })

  it('does not advertise dispatch when the account is disabled', async () => {
    api.listExperts.mockResolvedValue([{ ...expert, account_status: 'DISABLED', qualification_status: 'APPROVED' }])
    const wrapper = await page()
    expect(wrapper.text()).toContain('账号：停用')
    await wrapper.get('[data-expert-id] [aria-expanded]').trigger('click')
    expect(wrapper.text()).not.toContain('前往派单')
  })

  it('hands off only the chosen expert id even for two specialists with the same name', async () => {
    const second = { ...expert, id:'expert-2', username:'expert.two', qualification_status:'APPROVED' }
    api.listExperts.mockResolvedValue([{...expert, qualification_status:'APPROVED'}, second])
    const w = await page()
    await w.get('[data-expert-id="expert-2"] [aria-expanded]').trigger('click')
    await w.findAll('button').find(b => b.text() === '前往派单')!.trigger('click')
    expect(push).toHaveBeenCalledExactlyOnceWith({ path:'/platform/dispatch', query:{expert:second.id} })
  })

  it('shows a load error and never falls back to demo data', async () => {
    api.listExperts.mockRejectedValue(new Error('网络不可用'))
    const wrapper = await page()
    expect(wrapper.get('[role="alert"]').text()).toContain('网络不可用')
    expect(wrapper.text()).not.toContain('周教授')
  })

  it('keeps literal tags distinct from status labels in the collapsed filter summary', async () => {
    const w = await page()
    await w.get('form input[placeholder="完整标签"]').setValue('missing')
    await w.get('[data-filter=profile_status]').setValue('missing')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(w.get('.applied').text()).toContain('研究方向：missing')
    expect(w.get('.applied').text()).toContain('资料核对：资料有缺项')
  })

  it('combines discipline and maintenance filters, preserving bindings on explicit confirmation', async () => {
    const binding = {discipline_code:'0812', name:'计算机软件与理论'}
    const row = { ...expert, secondary_disciplines:[binding], profile_alerts:['DOCTORAL', 'STALE'], masters_supervisor:false, keywords:['A；B'] }
    api.listExperts.mockResolvedValue([row])
    api.updateExpert.mockResolvedValue({...row, version:2})
    const w = await page()
    await w.get('[data-filter=discipline_code]').setValue('0812')
    await w.get('[data-filter=secondary_discipline]').setValue(binding.name)
    await w.get('[data-filter=profile_status]').setValue('stale')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(api.listExperts).toHaveBeenLastCalledWith({discipline_code:'0812', secondary_discipline:binding.name, profile_status:'stale'})
    await w.get('[data-expert-id] [aria-expanded]').trigger('click')
    expect(w.get('.expert-detail').text()).toContain(binding.name)
    expect(w.get('[data-missing-profile]').text()).toContain('博导')
    expect(w.get('[data-missing-profile]').text()).not.toContain('硕导')
    await w.findAll('button').find(b => b.text() === '编辑资料')!.trigger('click')
    expect(w.get('[role=dialog] summary').text()).toContain('0812 计算机')
    expect(w.get('[role=dialog] details').attributes('open')).toBeUndefined()
    await w.get('[data-field=confirm_profile]').setValue(true)
    await w.get('[data-action=save-expert]').trigger('click')
    await flushPromises()
    expect(api.updateExpert).toHaveBeenCalledWith(row.id, expect.objectContaining({
      version:1, secondary_disciplines:[binding], confirm_profile:true, masters_supervisor:false, keywords:['A；B'],
    }))
  })

  it('keeps a secondary discipline tied to a selected parent when creating a profile', async () => {
    const w = await page()
    await fillExpert(w, 'new.one')
    expect(w.get('[role=dialog] details').attributes('open')).toBeDefined()
    await w.get('[data-add-secondary]').trigger('click')
    await w.get('[data-secondary-name]').setValue('计算机系统结构')
    const checkbox = w.get('[data-field=discipline_codes] input[value="0812"]')
    await checkbox.setValue(false)
    await w.get('[data-action=save-expert]').trigger('click')
    expect(api.createExpert).not.toHaveBeenCalled()
    expect(w.get('[role=alert]').text()).toContain('二级学科')
    await checkbox.setValue(true)
    api.createExpert.mockResolvedValue(expert)
    await w.get('[data-action=save-expert]').trigger('click')
    expect(api.createExpert).toHaveBeenCalledWith(expect.objectContaining({
      secondary_disciplines:[{discipline_code:'0812',name:'计算机系统结构'}],
    }), expect.any(Object))
  })

  it.each([true,false])('returns to the original paper even if the referred expert is unavailable (exists %s)', async exists => {
    const query = {thesis:'paper-b', expert:'expert-2'}
    api.listExperts.mockResolvedValue([expert, ...(exists ? [{...expert, id:'expert-2', username:'expert.two'}] : [])])
    const w = await page(undefined, query)
    expect(w.find('[data-expert-id="expert-2"] .expert-detail').exists()).toBe(exists)
    expect(w.find('[data-expert-id="expert-1"] .expert-detail').exists()).toBe(false)
    if (!exists) expect(w.text()).toContain('未找到')
    await w.get('[data-return-dispatch]').trigger('click')
    expect(push).toHaveBeenCalledExactlyOnceWith({path:'/platform/dispatch',query})
  })

  it('saves status and refreshes from server, with paused dispatch warning', async () => {
    api.setServiceStatus.mockResolvedValue({ ...expert, version: 2, service_status: 'UNAVAILABLE' })
    api.listExperts.mockResolvedValueOnce([expert]).mockResolvedValueOnce([{ ...expert, version: 2, service_status: 'UNAVAILABLE' }])
    const wrapper = await page()
    await wrapper.get('[data-action="pause-expert"]').trigger('click')
    await wrapper.get('[data-field="reason"]').setValue('暂停新任务')
    await wrapper.get('[data-action="save-status"]').trigger('click')
    await flushPromises()
    expect(api.setServiceStatus).toHaveBeenCalledWith('expert-1', { version: 1, status: 'UNAVAILABLE', reason: '暂停新任务' })
    expect(wrapper.text()).toContain('不可派单')
  })

  it('refreshes on version conflict and requires a new user decision', async () => {
    api.setServiceStatus.mockRejectedValue({ response: { status: 409 } })
    api.listExperts.mockResolvedValueOnce([expert]).mockResolvedValueOnce([{ ...expert, version: 2 }])
    const wrapper = await page()
    await wrapper.get('[data-action="pause-expert"]').trigger('click')
    await wrapper.get('[data-field="reason"]').setValue('暂停新任务')
    await wrapper.get('[data-action="save-status"]').trigger('click')
    await flushPromises()
    expect(api.setServiceStatus).toHaveBeenCalledTimes(1)
    expect(api.listExperts).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[role="alert"]').text()).toContain('重新确认')
  })

  it('keeps the exact receipt through a read failure and locates the saved expert outside the filter', async () => {
    const sameName = { ...expert, id:'expert-2', username:'expert.two' }
    const paused = { ...expert, service_status:'UNAVAILABLE', version:2 }
    api.setServiceStatus.mockResolvedValue(paused)
    api.listExperts.mockResolvedValueOnce([expert,sameName]).mockRejectedValueOnce(new Error('名单不可用'))
      .mockResolvedValue([sameName,paused])
    const w = await page(document.body)
    await w.get('[data-filter=service-status]').setValue('AVAILABLE')
    await w.get('[data-expert-id="expert-1"] [data-action=pause-expert]').trigger('click')
    expect(w.get('[role=dialog]').text()).toContain('已分配')
    expect(document.activeElement).toBe(w.get('[role=dialog] [data-cancel]').element)
    await w.get('[data-field=reason]').setValue('本学期暂停')
    await w.get('[data-action=save-status]').trigger('click')
    await flushPromises()
    const receipt = w.get('[role=status]').text()
    expect(receipt).toContain(expert.username)
    expect(receipt).toContain('已暂停接单')
    expect(w.get('[role=alert]').text()).toContain('无需重复提交')
    expect(document.activeElement).toBe(w.get('[role=alert] button').element)
    await w.get('[role=alert] button').trigger('click')
    await flushPromises()
    expect(w.find('[data-expert-id="expert-1"]').exists()).toBe(false)
    expect(w.get('[role=status]').text()).toContain('当前筛选')
    expect(document.activeElement).toBe(w.get('[role=status] button').element)
    await w.get('[role=status] button').trigger('click')
    await flushPromises()
    expect(w.get('[data-expert-id="expert-1"] .expert-detail').exists()).toBe(true)
    expect(w.find('[data-expert-id="expert-2"] .expert-detail').exists()).toBe(false)
    expect(document.activeElement).toBe(w.get('[data-expert-id="expert-1"] [aria-expanded]').element)
    expect(api.setServiceStatus).toHaveBeenCalledTimes(1)
    expect(api.listExperts).toHaveBeenCalledTimes(3)
    w.unmount()
  })

  it('does not claim a successful reload after a concurrent change and read failure', async () => {
    api.setServiceStatus.mockRejectedValue({response:{status:409,data:{code:'VERSION_CONFLICT'}}})
    api.listExperts.mockResolvedValueOnce([expert]).mockRejectedValueOnce(new Error('网络不可用'))
    const w = await page()
    await w.get('[data-action=pause-expert]').trigger('click')
    await w.get('[data-field=reason]').setValue('本学期暂停')
    await w.get('[data-action=save-status]').trigger('click')
    await flushPromises()
    expect(w.get('[role=alert]').text()).toContain('网络不可用')
    expect(w.text()).not.toContain('已刷新')
    await w.get('[role=alert] button').trigger('click')
    await flushPromises()
    expect(w.get('[role=alert]').text()).toContain('重新确认')
    expect(api.setServiceStatus).toHaveBeenCalledTimes(1)
  })

  it('keeps user input on a duplicate login instead of treating it as a version conflict', async () => {
    api.createExpert.mockRejectedValue({response:{status:409,data:{code:'RESOURCE_CONFLICT',message:'登录名已存在'}}})
    const w = await page()
    await fillExpert(w, 'expert.one')
    await w.get('[data-action=save-expert]').trigger('click')
    await flushPromises()
    expect(w.get('[role=dialog] [role=alert]').text()).toContain('登录名已存在')
    expect(w.get<HTMLInputElement>('[data-field=display_name]').element.value).toBe('新专家')
    expect(api.listExperts).toHaveBeenCalledTimes(1)
  })

  it('retries a create with the same key and locates the new account outside a server filter', async () => {
    const added = { ...expert, id:'new-id', username:'new.one', display_name:'新专家', unit:'乙大学' }
    api.createExpert.mockRejectedValueOnce(new Error('超时')).mockResolvedValueOnce(added)
    api.listExperts.mockResolvedValueOnce([expert]).mockResolvedValueOnce([expert])
      .mockResolvedValueOnce([expert]).mockResolvedValueOnce([expert,added])
    const wrapper = await page()
    await wrapper.get('[data-filter=doctoral_supervisor]').setValue('true')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    await fillExpert(wrapper, 'new.one')
    await wrapper.get('[data-action="save-expert"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-action="save-expert"]').trigger('click')
    await flushPromises()
    expect(api.createExpert).toHaveBeenCalledTimes(2)
    expect(api.createExpert.mock.calls[0]?.[1]).toEqual(api.createExpert.mock.calls[1]?.[1])
    expect(api.listExperts).toHaveBeenCalledTimes(3)
    expect(api.listExperts).toHaveBeenLastCalledWith({doctoral_supervisor:'true'})
    expect(wrapper.get('[role=status]').text()).toContain(added.username)
    expect(wrapper.get('[role=status]').text()).toContain('待审核')
    expect(wrapper.get('[role=status]').text()).toContain('当前筛选')
    await wrapper.get('[role=status] button').trigger('click')
    await flushPromises()
    expect(api.listExperts).toHaveBeenLastCalledWith({})
    expect(wrapper.get('[data-expert-id="new-id"] .expert-detail').exists()).toBe(true)
  })
})
