import { createPinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  listTenants: vi.fn(), createTenant: vi.fn(), listReviewers: vi.fn(), createReviewer: vi.fn(),
  listTenantColleges: vi.fn(), createTenantCollege: vi.fn(),
  suspendTenant: vi.fn(), resumeTenant: vi.fn(), disableReviewer: vi.fn(),
  enableReviewer: vi.fn(), resetReviewerPassword: vi.fn(), searchInstitutions: vi.fn(),
}))
vi.mock('@/api/systemOperations', () => api)
vi.mock('@/api/catalogs', () => ({searchInstitutions:api.searchInstitutions,previewCatalogImport:vi.fn(),applyCatalogImport:vi.fn()}))

import Page from '../pages/TenantPermissionsPage.vue'

enableAutoUnmount(afterEach)
afterEach(() => vi.unstubAllEnvs())
beforeEach(() => {
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.resetAllMocks()
  api.listTenants.mockResolvedValue([])
  api.listReviewers.mockResolvedValue([])
  api.createTenant.mockResolvedValue({})
  api.searchInstitutions.mockResolvedValue([{code:'4111010001',name:'北京大学',province:'北京市',level:'本科'}])
})

const tenant = {
  id: 'tenant-1', code: 'pilot', name: '试点大学', status: 'ACTIVE',
  root_organization: { id: 'org-1', external_id: 'root', name: '试点大学' },
  reviewer_count: 1, created_at: '2026-09-23T00:00:00Z', allowed_actions: ['SUSPEND'],
}
const secondTenant = {
  ...tenant, id: 'tenant-2', code: 'pilot-2', name: '第二大学',
  root_organization: { ...tenant.root_organization, id: 'org-2', name: '第二大学' },
}
const firstReviewer = {
  membership_id: 'member-1', user_id: 'user-1', username: 'school.one',
  display_name: 'A管理员', external_id: 'staff-1', status: 'ACTIVE', is_active: true,
}
const secondReviewer = {
  ...firstReviewer, membership_id: 'member-2', user_id: 'user-2',
  username: 'school.two', display_name: 'B管理员', external_id: 'staff-2',
}

function pending<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

async function page(attachTo?: HTMLElement) {
  const wrapper = mount(Page, { attachTo, global: { plugins: [createPinia()], stubs: {
    PortalLayout: { template: '<div><slot/><slot name="modal"/></div>' },
  } } })
  await flushPromises()
  return wrapper
}

async function chooseInstitution(wrapper: Awaited<ReturnType<typeof page>>) {
  await wrapper.get('input[aria-label="院校名称或学校标识码"]').setValue('北京大学')
  await wrapper.get('input[aria-label="院校名称或学校标识码"]').trigger('keydown', {key:'Enter'})
  await flushPromises()
  await wrapper.get('.institution-options button').trigger('click')
}

it('loads real tenants and distinguishes empty, failed, and retry states', async () => {
  api.listTenants.mockResolvedValueOnce([tenant]).mockRejectedValueOnce(new Error('加载失败')).mockResolvedValueOnce([])
  const wrapper = await page()
  expect(wrapper.text()).toContain('试点大学')
  expect(wrapper.text()).not.toContain('12,486')
  await wrapper.get('[data-action="reload-tenants"]').trigger('click')
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('加载失败')
  expect(wrapper.text()).not.toContain('试点大学')
  await wrapper.get('[data-action="reload-tenants"]').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('尚无学校租户')
})

it('returns to the institution query without silently retaining the previous choice', async () => {
  api.listTenants.mockResolvedValue([])
  const wrapper = await page(document.body)
  await wrapper.get('[data-action="new-tenant"]').trigger('click')
  await chooseInstitution(wrapper)
  expect(wrapper.find('.institution-options').exists()).toBe(false)
  const fields = wrapper.findAll<HTMLInputElement>('[role="dialog"] input[data-field]')
  for (const field of fields) await field.setValue('prior-school')
  await wrapper.get('[data-change-institution]').trigger('click')
  expect(fields.map(field => field.element.value)).toEqual(['', '', '', '', '', ''])
  expect(document.activeElement).toBe(wrapper.get('input[type="search"][aria-label="院校名称或学校标识码"]').element)
  await wrapper.get('[data-action="submit-tenant"]').trigger('click')
  expect(wrapper.text()).toContain('请先选择官方院校')
  expect(api.createTenant).not.toHaveBeenCalled()
})

it('creates a school with the approved fields, then clears the password', async () => {
  api.listTenants.mockResolvedValueOnce([]).mockResolvedValueOnce([tenant])
  api.createTenant.mockResolvedValue(tenant)
  api.listReviewers.mockResolvedValue([firstReviewer])
  const wrapper = await page()
  await wrapper.get('[data-action="new-tenant"]').trigger('click')
  await chooseInstitution(wrapper)
  await wrapper.get('[data-field="organization-id"]').setValue('root')
  await wrapper.get('[data-field="organization-name"]').setValue('试点大学')
  await wrapper.get('[data-field="reviewer-username"]').setValue('school.one')
  await wrapper.get('[data-field="reviewer-name"]').setValue('管理员')
  await wrapper.get('[data-field="reviewer-id"]').setValue('staff-1')
  await wrapper.get('[data-field="password"]').setValue('long-secret-1')
  await wrapper.get('[data-action="submit-tenant"]').trigger('click')
  await flushPromises()
  expect(api.createTenant).toHaveBeenCalledWith({
    code: '4111010001', institution_code:'4111010001', name: '北京大学', organization: { external_id: 'root', name: '试点大学' },
    reviewer: { username: 'school.one', display_name: '管理员', external_id: 'staff-1', password: 'long-secret-1' },
  }, expect.objectContaining({ idempotencyKey: expect.any(String) }))
  expect(wrapper.text()).toContain('试点大学')
  expect(wrapper.get('.feedback').text()).toContain(firstReviewer.username)
  expect(wrapper.get('.reviewer-list').text()).toContain(firstReviewer.username)
  await wrapper.get('[data-action="new-tenant"]').trigger('click')
  expect((wrapper.get('[data-field="password"]').element as HTMLInputElement).value).toBe('')
})

it('keeps the school receipt on refresh failure and only reads the new school on retry', async () => {
  const created = { ...secondTenant, name: '北京大学', code: '4111010001' }
  api.listTenants.mockResolvedValueOnce([tenant]).mockRejectedValueOnce(new Error('读取中断')).mockResolvedValue([tenant, created])
  api.createTenant.mockResolvedValue(created)
  const wrapper = await page()
  await wrapper.get('input[type="search"]').setValue(tenant.name)
  await wrapper.get('[data-action="select-tenant"]').trigger('click')
  await wrapper.get('[data-action="new-tenant"]').trigger('click')
  await chooseInstitution(wrapper)
  await wrapper.get('[data-field="password"]').setValue('long-secret-1')
  await wrapper.get('[data-action="submit-tenant"]').trigger('click')
  await flushPromises()
  expect(wrapper.get('.feedback[role="status"]').text()).toContain('学校已建立')
  expect(wrapper.get('.feedback[role="status"]').text()).toContain(created.name)
  expect(wrapper.get('[role="alert"]').text()).toContain('读取中断')
  await wrapper.get('[role="alert"] button').trigger('click')
  await flushPromises()
  expect(api.createTenant).toHaveBeenCalledTimes(1)
  expect(api.listReviewers).toHaveBeenLastCalledWith(created.id)
  expect(wrapper.get('.reviewer-panel').text()).toContain(created.name)
})

it('distinguishes an established administrator from a failed roster refresh', async () => {
  api.listTenants.mockResolvedValueOnce([{ ...tenant, reviewer_count:0 }]).mockResolvedValue([tenant])
  api.createReviewer.mockResolvedValue(firstReviewer)
  api.listReviewers.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('读取中断')).mockResolvedValue([firstReviewer])
  const wrapper = await page()
  await wrapper.get('[data-action="select-tenant"]').trigger('click')
  await flushPromises()
  expect(wrapper.get('.reviewer-panel .empty').text()).toContain('开通首个账号')
  await wrapper.get('[data-action="new-reviewer"]').trigger('click')
  const form = wrapper.get('[role="dialog"]')
  await form.get('input').setValue(firstReviewer.username)
  await form.get('[data-field="password"]').setValue('long-secret-1')
  await form.get('[data-action="submit-reviewer"]').trigger('click')
  await flushPromises()
  expect(wrapper.get('.feedback[role="status"]').text()).toContain(firstReviewer.username)
  expect(wrapper.get('[role="alert"]').text()).toContain('无需重复提交')
  await wrapper.get('[role="alert"] button').trigger('click')
  await flushPromises()
  expect(api.createReviewer).toHaveBeenCalledTimes(1)
  expect(wrapper.get('.reviewer-list').text()).toContain(firstReviewer.username)
})

it('names the reset target and drops its receipt, secret and late errors on switching schools', async () => {
  const refresh = pending<typeof firstReviewer[]>()
  api.listTenants.mockResolvedValue([tenant, secondTenant])
  api.listReviewers.mockResolvedValueOnce([firstReviewer]).mockReturnValueOnce(refresh.promise).mockResolvedValue([secondReviewer])
  const wrapper = await page()
  await wrapper.get('[data-action="select-tenant"]').trigger('click')
  await flushPromises()
  await wrapper.get('[data-action="reset-reviewer"]').trigger('click')
  const dialog = wrapper.get('[role="dialog"]')
  for (const text of [tenant.name, firstReviewer.display_name, firstReviewer.username, '会话将失效']) {
    expect(dialog.text()).toContain(text)
  }
  await dialog.get('[data-field="password"]').setValue('short')
  await dialog.get('[data-action="submit-reset"]').trigger('click')
  expect(dialog.get('[role="alert"]').text()).toContain('12 至 128')
  expect(api.resetReviewerPassword).not.toHaveBeenCalled()
  await dialog.get('[data-field="password"]').setValue('replacement-secret')
  await dialog.get('[data-action="submit-reset"]').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('密码已重置')
  await wrapper.findAll('[data-action="select-tenant"]')[1]!.trigger('click')
  refresh.reject(new Error('旧名单读取失败'))
  await flushPromises()
  expect(wrapper.text()).not.toContain('密码已重置')
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  await wrapper.get('[data-action="reset-reviewer"]').trigger('click')
  expect(wrapper.get('[role="dialog"]').text()).toContain(secondReviewer.username)
  expect(wrapper.get<HTMLInputElement>('[data-field="password"]').element.value).toBe('')
})

it('reports a duplicate administrator in the form without a misleading refresh prompt', async () => {
  api.listTenants.mockResolvedValue([tenant])
  api.listReviewers.mockResolvedValue([firstReviewer])
  api.createReviewer.mockRejectedValue({ response:{ status:409, data:{ code:'RESOURCE_CONFLICT', message:'用户名已存在' } } })
  const wrapper = await page()
  await wrapper.get('[data-action="select-tenant"]').trigger('click')
  await wrapper.get('[data-action="new-reviewer"]').trigger('click')
  const form = wrapper.get('[role="dialog"]')
  await form.get('input').setValue(firstReviewer.username)
  await form.get('[data-field="password"]').setValue('long-secret-1')
  await form.get('[data-action="submit-reviewer"]').trigger('click')
  await flushPromises()
  expect(form.get('[role="alert"]').text()).toBe('用户名已存在')
  expect(form.get<HTMLInputElement>('input').element.value).toBe(firstReviewer.username)
  expect(form.get<HTMLInputElement>('[data-field="password"]').element.value).toBe('')
  expect(api.createReviewer.mock.calls[0]?.[2]).toMatchObject({ handlesConflict:true })
})

it('retains non-secret fields but clears password after a failed create', async () => {
  api.createTenant.mockRejectedValueOnce(new Error('创建失败'))
  const wrapper = await page()
  await wrapper.get('[data-action="new-tenant"]').trigger('click')
  await chooseInstitution(wrapper)
  await wrapper.get('[data-field="reviewer-username"]').setValue(firstReviewer.username)
  await wrapper.get('[data-field="password"]').setValue('long-secret-1')
  await wrapper.get('[data-action="submit-tenant"]').trigger('click')
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('创建失败')
  expect(wrapper.text()).toContain('已选：4111010001 · 北京大学')
  expect((wrapper.get('[data-field="password"]').element as HTMLInputElement).value).toBe('')
  expect(wrapper.get<HTMLInputElement>('[data-field="reviewer-username"]').element.value).toBe(firstReviewer.username)
  await wrapper.get('[role="dialog"]').trigger('keydown', { key: 'Escape' })
  await wrapper.get('[data-action="new-tenant"]').trigger('click')
  expect(wrapper.get<HTMLInputElement>('[data-field="reviewer-username"]').element.value).toBe('')
})

it('uses server actions for tenant commands and refreshes the selected tenant', async () => {
  api.listTenants.mockResolvedValue([tenant])
  api.suspendTenant.mockResolvedValue({})
  const wrapper = await page()
  await wrapper.get('[data-action="select-tenant"]').trigger('click')
  await flushPromises()
  expect(api.listReviewers).toHaveBeenCalledWith('tenant-1')
  await wrapper.get('[data-action="suspend-tenant"]').trigger('click')
  expect(api.suspendTenant).not.toHaveBeenCalled()
  expect(wrapper.get('[role="dialog"]').text()).toContain(tenant.name)
  await wrapper.get('[data-action="confirm-suspend"]').trigger('click')
  await flushPromises()
  expect(api.suspendTenant).toHaveBeenCalledWith('tenant-1', expect.objectContaining({ idempotencyKey: expect.any(String) }))
  expect(api.listTenants).toHaveBeenCalledTimes(2)
  expect(api.listReviewers).toHaveBeenCalledTimes(2)
})

it('disables duplicate creation while pending and clears reset secrets after failure', async () => {
  let finish!: (value: unknown) => void
  api.createTenant.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  api.listTenants.mockResolvedValue([tenant])
  api.listReviewers.mockResolvedValue([{
    membership_id: 'member-1', user_id: 'user-1', username: 'school.one',
    display_name: '管理员', external_id: 'staff-1', status: 'ACTIVE', is_active: true,
  }])
  const wrapper = await page()
  await wrapper.get('[data-action="new-tenant"]').trigger('click')
  await chooseInstitution(wrapper)
  await wrapper.get('[data-field="password"]').setValue('long-secret-1')
  await wrapper.get('[data-action="submit-tenant"]').trigger('click')
  expect(wrapper.get('[data-action="submit-tenant"]').attributes('disabled')).toBeDefined()
  expect(wrapper.get('[data-change-institution]').element.matches(':disabled')).toBe(true)
  await wrapper.get('[data-action="submit-tenant"]').trigger('click')
  expect(api.createTenant).toHaveBeenCalledTimes(1)
  finish({})
  await flushPromises()
  await wrapper.get('[data-action="select-tenant"]').trigger('click')
  await flushPromises()
  await wrapper.get('[data-action="reset-reviewer"]').trigger('click')
  api.resetReviewerPassword.mockRejectedValueOnce(new Error('重置失败'))
  await wrapper.get('[data-field="password"]').setValue('replacement-secret')
  await wrapper.get('[data-action="submit-reset"]').trigger('click')
  await flushPromises()
  expect(api.resetReviewerPassword).toHaveBeenCalledWith('tenant-1', 'user-1', 'replacement-secret', expect.objectContaining({ idempotencyKey: expect.any(String) }))
  expect((wrapper.get('[data-field="password"]').element as HTMLInputElement).value).toBe('')
  expect(wrapper.get('[role="alert"]').text()).toContain('重置失败')
})

it('keeps the selected school reviewers when an older success arrives last', async () => {
  api.listTenants.mockResolvedValue([tenant, secondTenant])
  const first = pending<typeof firstReviewer[]>()
  const second = pending<typeof secondReviewer[]>()
  api.listReviewers.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  const wrapper = await page()
  await wrapper.findAll('[data-action="select-tenant"]')[0].trigger('click')
  await wrapper.findAll('[data-action="select-tenant"]')[1].trigger('click')
  expect(api.listReviewers.mock.calls.map(([id]) => id)).toEqual(['tenant-1', 'tenant-2'])
  second.resolve([secondReviewer])
  await flushPromises()
  expect(wrapper.text()).toContain('第二大学 · 学校管理员')
  expect(wrapper.text()).toContain('B管理员')
  first.resolve([firstReviewer])
  await flushPromises()
  expect(wrapper.text()).toContain('B管理员')
  expect(wrapper.text()).not.toContain('A管理员')
  expect(wrapper.text()).not.toContain('正在加载管理员')
})

it('opens colleges only for active schools and ignores stale results after switching schools', async () => {
  api.listTenants.mockResolvedValue([tenant, secondTenant, { ...tenant, id:'paused', status:'SUSPENDED' }])
  const first = pending<unknown[]>()
  api.listTenantColleges.mockReturnValueOnce(first.promise)
    .mockRejectedValueOnce(new Error('学院读取失败'))
    .mockResolvedValueOnce([{ ...secondTenant.root_organization, is_root:true }])
  const w = await page(document.body)
  const buttons = w.findAll('[data-action=select-colleges]')
  expect(buttons).toHaveLength(2)
  await buttons[0]!.trigger('click')
  await buttons[1]!.trigger('click')
  await flushPromises()
  expect(w.get('[role=alert]').text()).toContain('学院读取失败')
  await w.get('[role=alert] button').trigger('click')
  first.resolve([{ ...tenant.root_organization, name:'旧学校学院' }])
  await flushPromises()
  expect(api.listTenantColleges).toHaveBeenLastCalledWith(secondTenant.id)
  expect(w.get('.college-list').text()).toContain('根组织')
  expect(w.get('.college-list').text()).not.toContain('旧学校学院')
  await w.get('[data-action=return-tenants]').trigger('click')
  expect(document.activeElement).toBe(buttons[1]!.element)
  await w.get('[data-action=select-tenant]').trigger('click')
  expect(w.find('.college-list').exists()).toBe(false)
})

it('creates a college for the selected school and retries its read without repeating the write', async () => {
  const college = { id:'child', external_id:'cs', name:'计算机学院', is_root:false }
  api.listTenants.mockResolvedValue([tenant])
  api.listTenantColleges.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('刷新中断')).mockResolvedValue([college])
  api.createTenantCollege.mockRejectedValueOnce(new Error('连接中断')).mockResolvedValue(college)
  const w = await page(document.body)
  await w.get('[data-action=select-colleges]').trigger('click')
  await flushPromises()
  await w.get('[data-action=new-college]').trigger('click')
  expect(document.activeElement).toBe(w.get('[data-field=college-name]').element)
  expect(w.find('[data-field=password]').exists()).toBe(false)
  await w.get('[data-field=college-name]').setValue('计算机学院 ')
  await w.get('[data-field=college-id]').setValue(' cs')
  await w.get('[data-action=submit-college]').trigger('click')
  await flushPromises()
  expect(w.get('[role=alert]').text()).toContain('连接中断')
  await w.get('[data-action=submit-college]').trigger('click')
  await flushPromises()
  expect(api.createTenantCollege).toHaveBeenCalledWith(tenant.id, { external_id:'cs', name:'计算机学院' },
    expect.objectContaining({ idempotencyKey:expect.any(String) }))
  expect(api.createTenantCollege.mock.calls[0]).toEqual(api.createTenantCollege.mock.calls[1])
  expect(w.get('.feedback').text()).toContain('计算机学院')
  expect(w.get('[role=alert]').text()).toContain('无需重复提交')
  await w.get('[role=alert] button').trigger('click')
  await flushPromises()
  expect(w.get('.college-list').text()).toContain('计算机学院')
  expect(api.createTenantCollege).toHaveBeenCalledTimes(2)
})

it('ignores an older failure without clearing the current loading or success', async () => {
  api.listTenants.mockResolvedValue([tenant, secondTenant])
  const first = pending<typeof firstReviewer[]>()
  const second = pending<typeof secondReviewer[]>()
  api.listReviewers.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  const wrapper = await page()
  await wrapper.findAll('[data-action="select-tenant"]')[0].trigger('click')
  await wrapper.findAll('[data-action="select-tenant"]')[1].trigger('click')
  first.reject(new Error('旧学校加载失败'))
  await flushPromises()
  expect(wrapper.text()).toContain('正在加载管理员')
  expect(wrapper.text()).not.toContain('旧学校加载失败')
  second.resolve([secondReviewer])
  await flushPromises()
  expect(wrapper.text()).toContain('B管理员')
  expect(wrapper.text()).not.toContain('正在加载管理员')
})

it('does not reopen an old result after the school is cleared and another selected', async () => {
  api.listTenants.mockResolvedValueOnce([tenant, secondTenant]).mockResolvedValueOnce([secondTenant])
  const first = pending<typeof firstReviewer[]>()
  const second = pending<typeof secondReviewer[]>()
  api.listReviewers.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  const wrapper = await page()
  await wrapper.findAll('[data-action="select-tenant"]')[0].trigger('click')
  await wrapper.get('[data-action="reload-tenants"]').trigger('click')
  await flushPromises()
  expect(wrapper.text()).not.toContain('学校管理员')
  await wrapper.get('[data-action="select-tenant"]').trigger('click')
  second.resolve([secondReviewer])
  await flushPromises()
  first.resolve([firstReviewer])
  await flushPromises()
  expect(wrapper.text()).toContain('B管理员')
  expect(wrapper.text()).not.toContain('A管理员')
})

it('invalidates a pending reviewer request when schools refresh', async () => {
  api.listTenants.mockResolvedValue([tenant])
  const first = pending<typeof firstReviewer[]>()
  api.listReviewers.mockReturnValueOnce(first.promise)
  const wrapper = await page()
  await wrapper.get('[data-action="select-tenant"]').trigger('click')
  expect(wrapper.text()).toContain('正在加载管理员')
  await wrapper.get('[data-action="reload-tenants"]').trigger('click')
  await flushPromises()
  first.resolve([firstReviewer])
  await flushPromises()
  expect(wrapper.text()).not.toContain('A管理员')
  expect(wrapper.text()).not.toContain('正在加载管理员')
})

it('protects the sole active account, then disables only the selected namesake after recovery', async () => {
  const namesake = { ...secondReviewer, display_name: firstReviewer.display_name }
  api.listTenants.mockResolvedValue([{ ...tenant, reviewer_count: 2 }])
  api.listReviewers.mockResolvedValueOnce([firstReviewer, { ...namesake, is_active:false, status:'DISABLED' }])
    .mockResolvedValue([firstReviewer, namesake])
  const w = await page()
  await w.get('[data-action=select-tenant]').trigger('click')
  await flushPromises()
  expect(w.get('[data-action=disable-reviewer]').attributes('disabled')).toBeDefined()
  expect(w.get('.reviewer-panel').text()).toContain('至少保留一名')
  await w.get('[data-action=enable-reviewer]').trigger('click')
  await flushPromises()
  expect(api.enableReviewer).toHaveBeenCalledWith(tenant.id, namesake.user_id, expect.anything())
  await w.findAll('[data-action=disable-reviewer]')[1]!.trigger('click')
  for (const expected of [namesake.username, namesake.external_id, '会话']) expect(w.get('[role=dialog]').text()).toContain(expected)
  await w.get('[data-action=confirm-disable]').trigger('click')
  await flushPromises()
  expect(api.disableReviewer).toHaveBeenCalledExactlyOnceWith(tenant.id, namesake.user_id, expect.anything())
})

it('separates suspended school access from account state and returns focus to its management button', async () => {
  api.listTenants.mockResolvedValue([tenant, {...secondTenant, status:'SUSPENDED', allowed_actions:['RESUME']}])
  api.listReviewers.mockResolvedValue([firstReviewer, { ...secondReviewer, is_active:false, status:'DISABLED' }])
  const w = await page(document.body)
  const manage = w.findAll('[data-action=select-tenant]')[1]!
  await manage.trigger('click')
  await flushPromises()
  for (const action of ['new-reviewer','disable-reviewer','enable-reviewer','reset-reviewer']) {
    expect(w.get(`[data-action=${action}]`).attributes('disabled')).toBeDefined()
  }
  expect(document.activeElement).toBe(w.get('.reviewer-panel h2').element)
  expect(w.get('.reviewer-panel').text()).toContain('学校已暂停')
  expect(w.get('.reviewer-list .work-badge').text()).toContain('启用')
  await w.get('[data-action=return-tenants]').trigger('click')
  expect(document.activeElement).toBe(manage.element)
})

it('refreshes the selected roster, confirms the account, and clears it when filtering out its school', async () => {
  api.listTenants.mockResolvedValue([{ ...tenant, reviewer_count:2 }, secondTenant])
  api.listReviewers.mockResolvedValueOnce([firstReviewer]).mockResolvedValueOnce([{ ...firstReviewer, display_name: '新管理员' }, secondReviewer])
  const wrapper = await page()
  await wrapper.get('[data-action="select-tenant"]').trigger('click')
  await flushPromises()
  await wrapper.get('[data-action="reload-tenants"]').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('新管理员')
  await wrapper.get('[data-action="disable-reviewer"]').trigger('click')
  expect(wrapper.get('[role="dialog"]').text()).toContain(firstReviewer.username)
  await wrapper.get('[role="dialog"]').trigger('keydown', {key:'Escape'})
  expect(api.disableReviewer).not.toHaveBeenCalled()
  await wrapper.get('input[type="search"]').setValue('pilot-2')
  expect(wrapper.findAll('[data-action="select-tenant"]')).toHaveLength(1)
  expect(wrapper.text()).not.toContain('新管理员')
})
