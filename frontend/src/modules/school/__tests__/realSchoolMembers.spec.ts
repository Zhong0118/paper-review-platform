import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAuthStore } from '@/stores/auth'

const api = vi.hoisted(() => ({
  listColleges: vi.fn(), listMembers: vi.fn(), createMember: vi.fn(), updateMember: vi.fn(), disableMember: vi.fn(), enableMember: vi.fn(), resetMemberPassword: vi.fn(),
  listBatches: vi.fn(), listEligibilities: vi.fn(), createEligibility: vi.fn(), suspendEligibility: vi.fn(), resumeEligibility: vi.fn(),
}))
vi.mock('@/api/schoolOperations', () => api)
import Page from '../pages/SchoolMembersPage.vue'

enableAutoUnmount(afterEach)
afterEach(() => vi.unstubAllEnvs())
const colleges = [
  { id: 'root', external_id: 'main', name: '校本部', is_root: true },
  { id: 'cs', external_id: 'CS01', name: '计算机学院', is_root: false },
]
const student = { membership_id: 'student-1', organization_id: 'cs', user_id: 'user-1', username: 'student.one', display_name: '学生甲', external_id: '20270001', membership_type: 'STUDENT', status: 'ACTIVE', is_active: true, contact_phone: null, contact_email: null, updated_at: '2026-09-23T00:00:00Z' }
const supervisor = { ...student, membership_id: 'supervisor-1', user_id: 'user-2', username: 'supervisor.one', display_name: '导师甲', external_id: 'T-1', membership_type: 'SUPERVISOR' }
const batch = { id: 'batch-1', code: '2027', name: '2027 春季', status: 'DRAFT', start_at: null, end_at: null, rule_version: 1, version: 1, allowed_actions: ['EDIT', 'OPEN'] }
beforeEach(() => {
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.resetAllMocks()
  sessionStorage.clear()
  api.listColleges.mockResolvedValue(colleges)
  api.listMembers.mockImplementation(async (type: string) => type === 'STUDENT' ? [student] : [supervisor])
  api.listBatches.mockResolvedValue([batch])
  api.listEligibilities.mockResolvedValue([])
})

async function page(router?: Router) {
  const wrapper = mount(Page, { attachTo: document.body, global: { plugins: [createPinia(), ...(router ? [router] : [])], stubs: { PortalLayout: { template: '<div><slot/><slot name="modal"/></div>' } } } })
  await flushPromises()
  return wrapper
}

it('pages filtered lists and opens the exact student across batches without reloading', async () => {
  const students = Array.from({length: 12}, (_, i) => ({
    ...student, membership_id: 's'+i, external_id: 'X'+i, username: 'student.'+i,
  }))
  api.listMembers.mockImplementation(async type => type === 'STUDENT' ? students : [])
  const previous = {...batch, id:'older', code:'HIST-26', name:'秋季送审', status:'SUBMISSION_CLOSED'}
  api.listBatches.mockResolvedValue([batch, previous])
  const seats = students.map(row => ({
    id: 'seat-'+row.membership_id, student_membership_id:row.membership_id,
    student_no:row.external_id, student_name:row.display_name, review_batch_id:batch.id, status:'ELIGIBLE',
  }))
  api.listEligibilities.mockResolvedValue([...seats, {...seats[11], id:'previous', review_batch_id:previous.id}])
  const w = await page()
  expect(w.findAll('.rows li')).toHaveLength(10)
  await w.get('[data-field=member-search]').setValue('student.')
  await w.get('[data-field=unassigned]').setValue(true)
  await w.get('[aria-label="下一页"]').trigger('click')
  expect(w.findAll('.rows li')).toHaveLength(2)
  await w.findAll('[data-action=member-eligibilities]')[1]!.trigger('click')
  await w.get('[data-roster-batch]').setValue(previous.id)
  await w.get('[data-action=tab-student]').trigger('click')
  await flushPromises()
  expect(w.get<HTMLInputElement>('[data-field=member-search]').element.value).toBe('student.')
  expect(w.get<HTMLInputElement>('[data-field=unassigned]').element.checked).toBe(true)
  expect(w.get<HTMLSelectElement>('[aria-label="名单页码"]').element.value).toBe('2')
  expect(document.activeElement).toBe(w.findAll('[data-action=member-eligibilities]')[1]!.element)
  await w.get('[data-field=member-search]').setValue('X11')
  await w.get('[data-action=member-eligibilities]').trigger('click')
  expect(w.findAll('.rows li')).toHaveLength(2)
  expect(w.get('.rows').text()).toContain('已关闭新增')
  expect(w.find('.seat-status.active').exists()).toBe(false)
  await w.get('[data-field=member-search]').setValue('hist-26')
  expect(w.findAll('.rows li')).toHaveLength(1)
  expect(w.get('.rows').text()).toContain('秋季送审')
  await w.get('[data-clear-roster]').trigger('click')
  expect(w.findAll('.rows li')).toHaveLength(10)
  expect(api.listEligibilities).toHaveBeenCalledOnce()
  await w.get('[aria-label="下一页"]').trigger('click')
  api.listEligibilities.mockResolvedValue(seats.slice(0, 3))
  await w.get('[data-action=reload-members]').trigger('click')
  await flushPromises()
  expect(w.findAll('.rows li')).toHaveLength(3)
})

it('opens a scoped roster, preselects the batch for assignment and drops the form when switching batches', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path:'/school/members', component:Page }] })
  const archived = {...batch,id:'old',name:'旧批次',status:'ARCHIVED'}
  api.listBatches.mockResolvedValue([batch,archived])
  api.listEligibilities.mockResolvedValue([{id:'old-seat',review_batch_id:'old',student_name:'旧学生',student_no:'008',status:'ELIGIBLE'}])
  await router.push('/school/members?batchId=batch-1')
  const w = await page(router)
  expect(w.get<HTMLSelectElement>('[data-roster-batch]').element.value).toBe(batch.id)
  expect(w.text()).not.toContain('旧学生')
  await w.get('[data-action=new-eligibility]').trigger('click')
  expect(w.get<HTMLSelectElement>('[data-field=eligibility-batch]').element.value).toBe(batch.id)
  await router.push('/school/members?batchId=old')
  expect(w.find('[role=dialog]').exists()).toBe(false)
  expect(w.get('.rows').text()).toContain('旧学生')
  expect(w.find('[data-action=new-eligibility]').exists()).toBe(false)
  await w.get('[data-roster-batch]').setValue(batch.id)
  await flushPromises()
  expect(router.currentRoute.value.query.batchId).toBe(batch.id)
  expect(api.listEligibilities).toHaveBeenCalledOnce()

  const created = {id:'new-seat', review_batch_id:batch.id, student_membership_id:student.membership_id,
    student_name:student.display_name, student_no:student.external_id, status:'ELIGIBLE'}
  api.createEligibility.mockResolvedValue(created)
  api.listEligibilities.mockResolvedValue([created, { ...created, id:'near', student_membership_id:'s2', student_no:student.external_id+'1' }])
  await w.get('[data-action=new-eligibility]').trigger('click')
  await w.get('[data-field=eligibility-student]').setValue(student.membership_id)
  await w.get('[data-action=submit-eligibility]').trigger('click')
  await flushPromises()
  expect(api.createEligibility).toHaveBeenCalledWith(batch.id, expect.objectContaining({student_membership_id:student.membership_id}), expect.anything())
  expect(w.get('.rows').text()).toContain(student.external_id)
  expect(w.findAll('.rows li')).toHaveLength(1)
  expect(w.get<HTMLInputElement>('[data-field=member-search]').element.value).toBe(student.external_id)
})

it('returns to the original filter after assignment removes the last available student', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path:'/school/members', component:Page }] })
  await router.push('/school/members')
  const open = { ...batch, id:'open', code:'OPEN-01', status:'OPEN' }
  api.listBatches.mockResolvedValue([batch, open])
  const w = await page(router)
  await w.get('[data-field=member-search]').setValue(student.external_id)
  await w.get('[data-field=unassigned]').setValue(true)
  await w.get('[data-action=assign-member]').trigger('click')
  expect(w.get('[data-field=eligibility-batch] option[value=open]').text()).toContain('开放中')
  expect(w.get('[data-field=eligibility-batch] option[value=batch-1]').text()).toContain('草拟中')
  const seat = {id:'one', review_batch_id:open.id, student_membership_id:student.membership_id,
    student_name:student.display_name, student_no:student.external_id, status:'ELIGIBLE'}
  api.createEligibility.mockResolvedValue(seat)
  api.listEligibilities.mockResolvedValue([seat])
  await w.get('[data-field=eligibility-batch]').setValue(open.id)
  expect(w.get('.batch-choice strong').text()).toBe(open.name)
  expect(w.get('.batch-choice small').text()).toContain(open.code)
  await w.get('[data-action=submit-eligibility]').trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query.batchId).toBe(open.id)
  await w.get('[data-action=return-students]').trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query.batchId).toBeUndefined()
  expect(w.get<HTMLInputElement>('[data-field=member-search]').element.value).toBe(student.external_id)
  expect(w.get<HTMLInputElement>('[data-field=unassigned]').element.checked).toBe(true)
  expect(w.find('.rows').exists()).toBe(false)
  expect(document.activeElement).toBe(w.get('.work-filters').element)
})

it('never falls back to all students for an invalid roster link until the filter is explicitly cleared', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path:'/school/members', component:Page }] })
  api.listEligibilities.mockResolvedValue([{id:'seat',review_batch_id:batch.id,student_name:'名单学生',student_no:'008',status:'ELIGIBLE'}])
  await router.push('/school/members?batchId=unknown')
  const w = await page(router)
  for (const query of ['batchId=unknown','batchId=', 'batchId=batch-1&batchId=batch-1']) {
    await router.push('/school/members?'+query)
    expect(w.get('[role=alert]').text()).toContain('批次')
    expect(w.find('.rows').exists()).toBe(false)
    expect(w.find('[data-action=new-eligibility]').exists()).toBe(false)
  }
  await w.get('[data-clear-roster]').trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query.batchId).toBeUndefined()
  expect(w.get('.rows').text()).toContain('名单学生')
})

it('loads student, supervisor, and eligibility views from one refresh', async () => {
  const wrapper = await page()
  expect(api.listMembers).toHaveBeenCalledWith('STUDENT')
  expect(api.listMembers).toHaveBeenCalledWith('SUPERVISOR')
  expect(api.listBatches).toHaveBeenCalledOnce()
  expect(api.listEligibilities).toHaveBeenCalledExactlyOnceWith()
  expect(wrapper.text()).toContain('学生甲')
  await wrapper.get('[data-action="tab-supervisor"]').trigger('click')
  expect(wrapper.text()).toContain('导师甲')
  await wrapper.get('[data-action="tab-eligibility"]').trigger('click')
  expect(wrapper.text()).toContain('2027 春季')
})

it('creates one student at a time and clears password after success or failure', async () => {
  api.createMember.mockResolvedValueOnce(student).mockRejectedValueOnce(new Error('建立失败'))
  const wrapper = await page()
  await wrapper.get('[data-action="new-member"]').trigger('click')
  await wrapper.get('[data-field="member-username"]').setValue('student.new')
  await wrapper.get('[data-field="member-name"]').setValue('新学生')
  await wrapper.get('[data-field="member-id"]').setValue('20270002')
  await wrapper.get('[data-field="password"]').setValue('long-secret-1')
  await wrapper.get('[data-action="submit-member"]').trigger('click')
  await flushPromises()
  expect(api.createMember).toHaveBeenCalledWith({ membership_type: 'STUDENT', username: 'student.new', display_name: '新学生', external_id: '20270002', password: 'long-secret-1' }, expect.objectContaining({ idempotencyKey: expect.any(String) }))
  expect(JSON.stringify(sessionStorage)).not.toContain('long-secret-1')
  await wrapper.get('[data-action="new-member"]').trigger('click')
  await wrapper.get('[data-field="member-username"]').setValue('student.retry')
  await wrapper.get('[data-field="password"]').setValue('other-secret-1')
  await wrapper.get('[data-action="submit-member"]').trigger('click')
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('建立失败')
  expect((wrapper.get('[data-field="member-username"]').element as HTMLInputElement).value).toBe('student.retry')
  expect((wrapper.get('[data-field="password"]').element as HTMLInputElement).value).toBe('')
})

it('shows and changes college only for students, preserving version and creation keys', async () => {
  const wrapper = await page()
  expect(wrapper.get('[data-member-id="student-1"]').text()).toContain('计算机学院')
  await wrapper.get('[data-action=edit-member]').trigger('click')
  const selector = '[data-field=member-college]'
  expect((wrapper.get(selector).element as HTMLSelectElement).value).toBe('cs')
  await wrapper.get(selector).setValue('root')
  expect(wrapper.get('[role=dialog]').text()).toContain('已有送审论文')
  await wrapper.get('[data-action=submit-edit]').trigger('click')
  await flushPromises()
  expect(api.updateMember).toHaveBeenCalledWith('student-1', expect.objectContaining({
    expected_updated_at: student.updated_at, organization_id: 'root',
  }))
  await wrapper.get('[data-action=new-member]').trigger('click')
  await wrapper.get(selector).setValue('cs')
  await wrapper.get('[data-field=password]').setValue('long-secret-1')
  await wrapper.get('[data-action=submit-member]').trigger('click')
  await flushPromises()
  expect(api.createMember).toHaveBeenCalledWith(expect.objectContaining({ organization_id: 'cs' }),
    expect.objectContaining({ idempotencyKey: expect.any(String) }))
  await wrapper.get('[data-action=tab-supervisor]').trigger('click')
  await wrapper.get('[data-action=edit-member]').trigger('click')
  expect(wrapper.find(selector).exists()).toBe(false)
  await wrapper.get('[data-action=submit-edit]').trigger('click')
  await flushPromises()
  expect(api.updateMember.mock.calls.at(-1)?.[1]).not.toHaveProperty('organization_id')
})

it('keeps the current college on a failed read and retries without losing edits', async () => {
  api.listColleges.mockRejectedValueOnce(new Error('暂不可用')).mockRejectedValueOnce(new Error('暂不可用'))
  const wrapper = await page()
  await wrapper.get('[data-action=edit-member]').trigger('click')
  expect(wrapper.get('[role=dialog]').text()).toContain('保留当前')
  await wrapper.get('[data-action=submit-edit]').trigger('click')
  await flushPromises()
  expect(api.updateMember.mock.calls[0][1]).not.toHaveProperty('organization_id')
  await wrapper.get('[data-action=edit-member]').trigger('click')
  await wrapper.get('[data-field=member-phone]').setValue('13800000001')
  await wrapper.get('[role=dialog] [data-action=retry-colleges]').trigger('click')
  await flushPromises()
  expect((wrapper.get('[data-field=member-college]').element as HTMLSelectElement).value).toBe('cs')
  expect((wrapper.get('[data-field=member-phone]').element as HTMLInputElement).value).toBe('13800000001')
  expect(api.updateMember).toHaveBeenCalledOnce()
})

it('reports a completed password reset even if refreshing the list fails, and retries only the read', async () => {
  const w = await page()
  useAuthStore().user = { id: 'reviewer-1', role: 'school_reviewer', displayName: '审核员', tenantCode: 'school-a' }
  api.resetMemberPassword.mockResolvedValueOnce(student)
  api.listBatches.mockRejectedValueOnce(new Error('读取批次失败'))
  await w.get('[data-action=reset-member]').trigger('click')
  const target = w.get('[role=dialog]').text()
  expect(target).toContain('school-a')
  expect(target).toContain(student.display_name)
  expect(target).toContain(student.username)
  expect(target).toContain('所有设备上的登录将失效')
  expect(api.resetMemberPassword).not.toHaveBeenCalled()
  await w.get('[data-field=password]').setValue('replacement-secret')
  await w.get('[data-action=submit-reset]').trigger('click')
  await flushPromises()
  expect(w.find('[role=dialog]').exists()).toBe(false)
  expect(w.get('[role=status]').text()).toContain('密码已重置')
  expect(w.get('[role=alert]').text()).toContain('读取批次失败')
  expect(w.text()).not.toContain('replacement-secret')
  await w.get('[role=alert] button').trigger('click')
  await flushPromises()
  expect(api.resetMemberPassword).toHaveBeenCalledOnce()
  expect(w.find('[role=alert]').exists()).toBe(false)
  expect(w.get('.rows').text()).toContain(student.display_name)
})

it('keeps the newly assigned batch and student across a failed roster read and a retry', async () => {
  const w = await page()
  const seat = {id:'seat', review_batch_id:batch.id, student_membership_id:student.membership_id,
    student_name:student.display_name, student_no:student.external_id, status:'ELIGIBLE'}
  api.createEligibility.mockResolvedValueOnce(seat)
  api.listEligibilities.mockRejectedValueOnce(new Error('读取资格失败')).mockResolvedValueOnce([seat])
  await w.get('[data-action=assign-member]').trigger('click')
  await w.get('[data-field=eligibility-batch]').setValue(batch.id)
  await w.get('[data-action=submit-eligibility]').trigger('click')
  await flushPromises()
  expect(w.get('[role=status]').text()).toContain('送审资格已建立')
  expect(w.get('[role=alert]').text()).toContain('读取资格失败')
  await w.get('[role=alert] button').trigger('click')
  await flushPromises()
  expect(w.get<HTMLSelectElement>('[data-roster-batch]').element.value).toBe(batch.id)
  expect(w.get<HTMLInputElement>('[data-field=member-search]').element.value).toBe(student.external_id)
  expect(w.get('.rows').text()).toContain(student.external_id)
  expect(api.createEligibility).toHaveBeenCalledOnce()
  await w.get('[data-clear-roster]').trigger('click')
  expect(w.text()).not.toContain('送审资格已建立')
})

it('does not announce a late suspension on a different batch', async () => {
  const router = createRouter({ history:createMemoryHistory(), routes:[{path:'/school/members',component:Page}] })
  await router.push('/school/members?batchId=batch-1')
  api.listBatches.mockResolvedValue([batch, {...batch,id:'other',name:'秋季'}])
  api.listEligibilities.mockResolvedValue([{id:'seat',review_batch_id:batch.id,student_no:'001',status:'ELIGIBLE'}])
  let finish!: () => void
  api.suspendEligibility.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
  const w = await page(router)
  await w.get('.rows button').trigger('click')
  await router.push('/school/members?batchId=other')
  finish()
  await flushPromises()
  expect(w.get<HTMLSelectElement>('[data-roster-batch]').element.value).toBe('other')
  expect(w.text()).not.toContain('资格状态已更新')
})

it('does not submit a member twice while creation is pending', async () => {
  let finish!: (value: unknown) => void
  api.createMember.mockReturnValue(new Promise(resolve => { finish = resolve }))
  const wrapper = await page()
  await wrapper.get('[data-action="new-member"]').trigger('click')
  await wrapper.get('[data-field="password"]').setValue('long-secret-1')
  await wrapper.get('[data-action="submit-member"]').trigger('click')
  expect(wrapper.get('[data-action="submit-member"]').attributes('disabled')).toBeDefined()
  await wrapper.get('[data-action="submit-member"]').trigger('click')
  expect(api.createMember).toHaveBeenCalledOnce()
  finish(student)
  await flushPromises()
})

it('updates only editable member fields and protects status and password commands', async () => {
  api.updateMember.mockResolvedValue(student)
  api.disableMember.mockResolvedValue(student)
  api.resetMemberPassword.mockRejectedValueOnce(new Error('重置失败')).mockResolvedValueOnce(student)
  const wrapper = await page()
  await wrapper.get('[data-action="edit-member"]').trigger('click')
  await wrapper.get('[data-field="member-name"]').setValue('学生甲修订')
  await wrapper.get('[data-action="submit-edit"]').trigger('click')
  await flushPromises()
  expect(api.updateMember).toHaveBeenCalledWith('student-1', expect.objectContaining({ display_name: '学生甲修订', expected_updated_at: student.updated_at }))
  await wrapper.get('[data-action="disable-member"]').trigger('click')
  expect(wrapper.get('[role=dialog]').text()).toContain(student.username)
  expect(wrapper.get('[role=dialog]').text()).toContain(student.display_name)
  await wrapper.get('[role=dialog]').trigger('keydown', { key: 'Escape' })
  expect(wrapper.find('[role=dialog]').exists()).toBe(false)
  expect(api.disableMember).not.toHaveBeenCalled()
  await wrapper.get('[data-action="disable-member"]').trigger('click')
  await wrapper.get('[data-action="confirm-disable"]').trigger('click')
  await flushPromises()
  expect(api.disableMember).toHaveBeenCalledWith('student-1', expect.objectContaining({ idempotencyKey: expect.any(String) }))
  await wrapper.get('[data-action="reset-member"]').trigger('click')
  await wrapper.get('[data-field="password"]').setValue('replacement-secret')
  await wrapper.get('[data-action="submit-reset"]').trigger('click')
  await flushPromises()
  expect(api.resetMemberPassword).toHaveBeenCalledWith('student-1', 'replacement-secret', expect.objectContaining({ idempotencyKey: expect.any(String) }))
  expect((wrapper.get('[data-field="password"]').element as HTMLInputElement).value).toBe('')
  await wrapper.get('[data-field="password"]').setValue('replacement-success')
  await wrapper.get('[data-action="submit-reset"]').trigger('click')
  await flushPromises()
  expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('replacement-success')
})

it('closes a stale edit after a version conflict and refreshes member data', async () => {
  api.updateMember.mockRejectedValue({ response: { status: 409 } })
  const wrapper = await page()
  await wrapper.get('[data-action="edit-member"]').trigger('click')
  await wrapper.get('[data-action="submit-edit"]').trigger('click')
  await flushPromises()
  expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  expect(wrapper.get('[role="alert"]').text()).toContain('数据已变更')
  expect(api.listMembers).toHaveBeenCalledTimes(4)
})

it('offers only active members and draft/open batches for a new eligibility', async () => {
  const inactive = { ...student, membership_id: 'student-disabled', username: 'student.disabled', is_active: false, status: 'DISABLED' }
  const archived = { ...batch, id: 'batch-archived', name: '旧批次', status: 'ARCHIVED' }
  api.listMembers.mockImplementation(async (type: string) => type === 'STUDENT' ? [student, inactive] : [supervisor])
  api.listBatches.mockResolvedValue([batch, archived])
  api.createEligibility.mockResolvedValue({})
  const wrapper = await page()
  await wrapper.get('[data-action="tab-eligibility"]').trigger('click')
  await wrapper.get('[data-action="new-eligibility"]').trigger('click')
  expect(wrapper.get('[data-field="eligibility-student"]').text()).toContain('学生甲')
  expect(wrapper.get('[data-field="eligibility-student"]').text()).not.toContain('student.disabled')
  expect(wrapper.get('[data-field="eligibility-batch"]').text()).toContain('2027 春季')
  expect(wrapper.get('[data-field="eligibility-batch"]').text()).not.toContain('旧批次')
  await wrapper.get('[data-field="eligibility-batch"]').setValue('batch-1')
  await wrapper.get('[data-field="eligibility-student"]').setValue('student-1')
  await wrapper.get('[data-field="eligibility-supervisor"]').setValue('supervisor-1')
  await wrapper.get('[data-action="submit-eligibility"]').trigger('click')
  await flushPromises()
  expect(api.createEligibility).toHaveBeenCalledWith('batch-1', expect.objectContaining({ student_membership_id: 'student-1', supervisor_membership_id: 'supervisor-1' }), expect.objectContaining({ idempotencyKey: expect.any(String) }))
})

it('drops the previous supervisor and degree when changing students directly or through the batch', async () => {
  const second = { ...student, membership_id:'s2', display_name:'学生乙', external_id:'20270002' }
  const open = { ...batch, id:'open', name:'秋季', status:'OPEN' }
  api.listMembers.mockImplementation(async type => type === 'STUDENT' ? [student, second] : [supervisor])
  api.listBatches.mockResolvedValue([batch, open])
  api.listEligibilities.mockResolvedValue([{
    id:'e', review_batch_id:'open', student_membership_id:student.membership_id, status:'ELIGIBLE',
    student_name:student.display_name, student_no:student.external_id,
  }])
  const w = await page()
  await w.get('[data-action=tab-eligibility]').trigger('click')
  await w.get('[data-action=new-eligibility]').trigger('click')
  const group = w.get<HTMLSelectElement>('[data-field=eligibility-batch]')
  const member = w.get<HTMLSelectElement>('[data-field=eligibility-student]')
  const teacher = w.get<HTMLSelectElement>('[data-field=eligibility-supervisor]')
  const degree = w.get<HTMLInputElement>('[data-field=degree-type]')
  await group.setValue(batch.id)
  await member.setValue(second.membership_id)
  await teacher.setValue(supervisor.membership_id)
  await degree.setValue('硕士')
  await member.setValue(student.membership_id)
  expect([teacher.element.value, degree.element.value]).toEqual(['', ''])
  await teacher.setValue(supervisor.membership_id)
  await degree.setValue('博士')
  await group.setValue(open.id)
  expect([member.element.value, teacher.element.value, degree.element.value]).toEqual(['', '', ''])
  await member.setValue(second.membership_id)
  await w.get('[data-action=submit-eligibility]').trigger('click')
  expect(api.createEligibility).toHaveBeenCalledWith(open.id, {
    student_membership_id: second.membership_id, supervisor_membership_id: null, degree_type: null,
  }, expect.anything())
})

it('finds available students and opens an assignment for the exact member, excluding suspended open seats', async () => {
  const open = { ...batch, id:'open', name:'秋季', status:'OPEN' }
  const second = { ...student, membership_id:'s2', display_name:'学生乙', username:'user.two', external_id:'20270002' }
  const disabled = { ...student, membership_id:'s3', display_name:'已停用', is_active:false }
  api.listMembers.mockImplementation(async type => type === 'STUDENT' ? [student, second, disabled] : [])
  api.listBatches.mockResolvedValue([batch, open])
  api.listEligibilities.mockResolvedValue([{
    id:'e', review_batch_id:'open', student_membership_id:student.membership_id, status:'SUSPENDED',
    student_name:student.display_name, student_no:student.external_id,
  }])
  const w = await page()
  expect(w.text()).toContain('秋季 · 已暂停')
  await w.get('[data-field=member-search]').setValue('20270002')
  expect(w.text()).toContain('学生乙')
  expect(w.text()).not.toContain('学生甲')
  await w.get('[data-field=member-search]').setValue('')
  await w.get('[data-field=unassigned]').setValue(true)
  expect(w.findAll('.rows li')).toHaveLength(1)
  await w.get('[data-action=assign-member]').trigger('click')
  expect(w.get<HTMLSelectElement>('[data-field=eligibility-student]').element.value).toBe('s2')
  await w.get('[data-field=eligibility-batch]').setValue('open')
  await w.get('[data-action=submit-eligibility]').trigger('click')
  await flushPromises()
  expect(api.createEligibility).toHaveBeenCalledWith('open', expect.objectContaining({student_membership_id:'s2'}), expect.anything())
  await w.get('[data-action=tab-eligibility]').trigger('click')
  await w.get('[data-action=new-eligibility]').trigger('click')
  await w.get('[data-field=eligibility-batch]').setValue('batch-1')
  await w.get('[data-field=eligibility-student]').setValue('student-1')
  expect(w.get('[role=dialog]').text()).toContain('秋季 · 已暂停')
  expect(w.get('[data-action=submit-eligibility]').attributes('disabled')).toBeUndefined()
  await w.get('[data-field=eligibility-batch]').setValue('open')
  expect(w.get('[data-field=eligibility-student]').text()).not.toContain('学生甲')
  expect(w.get('[data-action=submit-eligibility]').attributes('disabled')).toBeDefined()
})

it('refreshes a stale roster before another attempt and does not offer the same batch twice', async () => {
  api.listEligibilities.mockResolvedValueOnce([]).mockResolvedValue([{
    id:'e', review_batch_id:batch.id, student_membership_id:student.membership_id,
    student_name:student.display_name, student_no:student.external_id, status:'ELIGIBLE',
  }])
  api.createEligibility.mockRejectedValueOnce({response:{status:409}})
  const w = await page()
  await w.get('[data-action=assign-member]').trigger('click')
  await w.get('[data-field=eligibility-batch]').setValue(batch.id)
  await w.get('[data-action=submit-eligibility]').trigger('click')
  await flushPromises()
  expect(w.find('[role=dialog]').exists()).toBe(false)
  expect(w.get('[role=alert]').text()).toContain('重新核对')
  expect(w.find('[data-action=assign-member]').exists()).toBe(false)
  expect(api.createEligibility).toHaveBeenCalledTimes(1)
})

it('combines batch, supervisor and suspension filters without changing the roster', async () => {
  api.listBatches.mockResolvedValue([batch,{...batch,id:'two',name:'秋季'}])
  api.listEligibilities.mockResolvedValue(['batch-1','two'].map(id=>({
    id,review_batch_id:id,student_membership_id:student.membership_id,student_name:'同名学生',
    student_no:id==='two'?'8301':'0801',supervisor_name:'孙老师',status:id==='two'?'SUSPENDED':'ELIGIBLE'
  })))
  const w=await page()
  await w.get('[data-action=tab-eligibility]').trigger('click')
  await w.get('[data-roster-batch]').setValue('two')
  await w.get('[data-field=member-search]').setValue('孙老师')
  expect(w.get('.rows').text()).toContain('8301')
  expect(w.get('.rows').text()).not.toContain('0801')
  await w.get('[data-roster-status]').setValue('ELIGIBLE')
  expect(w.text()).toContain('没有符合条件的资格')
  expect(api.listEligibilities).toHaveBeenCalledExactlyOnceWith()
})
