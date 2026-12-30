import { createPinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ReviewWorkspacePage from '../pages/ReviewWorkspacePage.vue'
import ExpertTasksPage from '../pages/ExpertTasksPage.vue'
import InvitationPage from '../pages/InvitationPage.vue'
import ReviewFormPane from '../components/ReviewFormPane.vue'
import { useAuthStore } from '@/stores/auth'
import { httpApi } from '@/api/request'
import ExtensionPanel from '@/modules/dispatch/components/ExtensionPanel.vue'

const api = vi.hoisted(() => ({
  getTaskCorrections: vi.fn(), listExpertTasks: vi.fn(), getReviewRules: vi.fn(), getReviewDraft: vi.fn(), getReviewResult: vi.fn(),
  saveReviewDraft: vi.fn(), submitFinalReview: vi.fn(), getMaterials: vi.fn(),
  getFileContent: vi.fn(), acceptTask: vi.fn(), getInvitation: vi.fn(), rejectTask: vi.fn(),
}))
vi.mock('@/api/expertTasks', () => api)
vi.mock('@/api/review', () => api)
vi.mock('@/api/files', () => api)
vi.mock('@/api/corrections', () => api)

const openPdf = vi.hoisted(() => vi.fn())
vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: openPdf }))

enableAutoUnmount(afterEach)
const score = {
  topicValue: 12, literatureTheory: 12, methodology: 16, innovation: 20,
  writingStandards: 8, resultsWorkload: 12, recommendation: '建议修改后通过',
  strengths: '结构清楚', issues: '需要补充实验', revisionAdvice: '补实验', overallComment: '真实任务 B 的意见',
}
const rows = [
  { id: 'a', status: 'SUBMITTED', anonymous_title: '旧论文 A', allowed_actions: ['VIEW_SUBMITTED'] },
  { id: 'b', status: 'IN_REVIEW', anonymous_title: '论文 B', allowed_actions: ['CONTINUE_REVIEW'] },
]
const createUrl = vi.fn(() => 'blob:paper-b')
const revokeUrl = vi.fn()

beforeEach(() => {
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.clearAllMocks()
  api.listExpertTasks.mockResolvedValue(rows)
  api.getTaskCorrections.mockResolvedValue({ requests: [] })
  api.getReviewDraft.mockResolvedValue({ ...score, revision: 4 })
  api.saveReviewDraft.mockResolvedValue({ revision: 5 })
  api.getReviewRules.mockResolvedValue({ version: 'pilot-single-v1', required_experts: 1, mode: 'sum_dimensions',
    dimensions: [
      { key: 'topicValue', label: '选题价值', max_score: 15 },
      { key: 'literatureTheory', label: '文献与理论基础', max_score: 15 },
      { key: 'methodology', label: '研究方法', max_score: 20 },
      { key: 'innovation', label: '创新性', max_score: 25 },
      { key: 'writingStandards', label: '写作与学术规范', max_score: 10 },
      { key: 'resultsWorkload', label: '研究成果与工作量', max_score: 15 },
    ], bands: [] })
  api.getReviewResult.mockResolvedValue({ ...score, overallComment: '正式意见 A' })
  api.getMaterials.mockResolvedValue({ task_id: 'b', files: [{ file_id: 'file-b', filename: '匿名论文.pdf', purpose: 'anonymous' }] })
  openPdf.mockImplementation(() => ({ promise: Promise.resolve({ numPages: 48 }), destroy: vi.fn() }))
  api.getFileContent.mockResolvedValue(Object.assign(new Blob(['%PDF-test'], { type: 'application/pdf' }), {
    arrayBuffer: async () => new ArrayBuffer(10),
  }))
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrl })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeUrl })
})
afterEach(() => { vi.unstubAllEnvs() })

async function mountPage(path = '/expert/review?task_id=b') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/expert/review', component: ReviewWorkspacePage },
      { path: '/expert/tasks', component: ExpertTasksPage },
      { path: '/login', component: { template: '<main />' } },
      { path: '/expert/invitation', component: InvitationPage },
    ],
  })
  await router.push(path)
  const wrapper = mount(RouterView, {
    global: {
      plugins: [createPinia(), router],
      stubs: { PortalLayout: { template: '<div><slot/><slot name="modal"/></div>' } },
    },
  })
  await flushPromises()
  return { wrapper, router }
}

describe('real expert workspace', () => {
  it('renders a real invitation without invented fee or deadline and lets the expert reject it', async () => {
    api.listExpertTasks.mockResolvedValue([{ id: 'invite-1', status: 'INVITED' }])
    api.getInvitation.mockResolvedValue({ id: 'invite-1', status: 'INVITED', anonymous_id: 'A-001',
      anonymous_title: '匿名论文', discipline_code: '0812', discipline_name: '计算机科学与技术' })
    const { wrapper } = await mountPage('/expert/invitation')
    expect(wrapper.text()).toContain('匿名论文')
    expect(wrapper.text()).not.toContain('正在加载邀请信息')
    expect(wrapper.text()).not.toContain('评阅费')
    expect(wrapper.text()).not.toContain('¥')
    await wrapper.get('[data-action="open-reject-dialog"]').trigger('click')
    expect(wrapper.text()).toContain('拒绝任务')
  })
  it('offers invitation details and rejects only the selected task, even with two invitations', async () => {
    api.listExpertTasks.mockResolvedValue(rows.map(row => ({ ...row, status: 'INVITED', allowed_actions: ['ACCEPT_TASK', 'REJECT_TASK'] })))
    api.getInvitation.mockResolvedValue({ id: 'b', status: 'INVITED', anonymous_id: 'B-002', anonymous_title: '论文 B',
      review_days: 5, deadline: { overdue: true, accept_due_at: '2026-11-01T01:00:00Z' } })
    const { wrapper, router } = await mountPage('/expert/tasks')
    await wrapper.get('[data-expert-task="b"] [data-action="view-invitation"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('接单后 5 个自然日')
    expect(wrapper.text()).toContain('已逾期，仍可接单')
    expect(wrapper.text()).not.toContain('PAGE-009')
    expect(router.currentRoute.value.query.task_id).toBe('b')
    expect(api.getInvitation).toHaveBeenCalledWith('b')
    await wrapper.get('[data-action="open-reject-dialog"]').trigger('click')
    expect(wrapper.get('[role="dialog"]').text()).toContain('论文 B')
    await wrapper.get('[data-reject-reason]').setValue('利益冲突')
    await wrapper.get('[data-action="confirm-reject-task"]').trigger('click')
    await flushPromises()
    expect(api.rejectTask).toHaveBeenCalledWith('b', '利益冲突')
    expect(router.currentRoute.value.path).toBe('/expert/tasks')
  })

  it.each(['', '?task_id=missing', '?task_id=b&task_id=a'])('never guesses between invitations for %s', async suffix => {
    api.listExpertTasks.mockResolvedValue(rows.map(row => ({ ...row, status: 'INVITED' })))
    const { wrapper } = await mountPage('/expert/invitation' + suffix)
    expect(api.getInvitation).not.toHaveBeenCalled()
    expect(wrapper.find('[data-action="accept-task"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('任务列表')
  })

  it('shows only actionable corrections in their group and opens that task', async () => {
    api.listExpertTasks.mockResolvedValue([{ ...rows[0], correction_required: true }, rows[1]])
    const { wrapper } = await mountPage('/expert/tasks')
    await wrapper.get('[data-tab="CORRECTION_PENDING"]').trigger('click')
    expect(wrapper.get('[data-expert-task]').attributes('data-expert-task')).toBe('a')
    expect(wrapper.get('[data-action="view-submitted"]').text()).toContain('更正')
  })

  it('keeps saving feedback by the form and catches non-integer scores before submission', async () => {
    const { wrapper } = await mountPage()
    await wrapper.get('input[name="innovation"]').setValue('15.5')
    expect(wrapper.get('[data-action="next-review-step"]').text()).toContain('修正分值')
    expect(wrapper.get('[data-score-error]').text()).toContain('整数')
    expect(wrapper.get('.review-form [role="status"]').text()).toContain('未保存')
    expect(wrapper.get('[data-action="submit-final-review"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('a[href="#review-form-title"]').exists()).toBe(true)
  })

  it('loads the explicit task and its PDF, with no demo content', async () => {
    const { wrapper } = await mountPage()
    expect(api.getReviewDraft).toHaveBeenCalledWith('b')
    expect(api.getMaterials).toHaveBeenCalledWith('b', expect.any(AbortSignal))
    expect(api.getFileContent).toHaveBeenCalledWith('file-b', api.getMaterials.mock.calls[0]![1])
    expect(wrapper.get('#review-document .surface').attributes('aria-label')).toBe('匿名论文 PDF')
    expect(createUrl).toHaveBeenCalledWith(await api.getFileContent.mock.results[0]!.value)
    expect(wrapper.get('a[target="_blank"]').attributes('href')).toBe('blob:paper-b')
    expect(wrapper.text()).toContain('论文 B')
    expect(wrapper.text()).not.toContain('旧论文 A')
    expect(wrapper.text()).not.toContain('86 页')
    expect(wrapper.text()).not.toContain('多模态推理框架')
    expect(wrapper.get('textarea[name="overallComment"]').element).toHaveProperty('value', score.overallComment)
    wrapper.getComponent(ReviewFormPane).vm.$emit('save', score)
    await flushPromises()
    expect(api.saveReviewDraft).toHaveBeenCalledWith('b', score, 4)
  })

  it('keeps only the authorized page number for this login, without downloading on each turn', async () => {
    const { wrapper, router } = await mountPage('/expert/tasks')
    const auth = useAuthStore()
    auth.setSession('first', { id: 'one', role: 'expert', displayName: null })
    try {
      const open = async () => {
        await router.push('/expert/review?task_id=b')
        await vi.waitFor(() => expect(wrapper.get('[aria-label="PDF 物理页码"]').attributes('max')).toBe('48'))
        return wrapper.get<HTMLInputElement>('[aria-label="PDF 物理页码"]')
      }
      const number = await open()
      await number.setValue('24')
      await wrapper.get('#review-document .surface').trigger('keydown', { key: 'ArrowRight' })
      await number.setValue('49')
      expect(number.element.value).toBe('25')
      expect(wrapper.get('#review-document a[target="_blank"]').attributes('href')).toBe('blob:paper-b#page=25')
      expect(api.getFileContent).toHaveBeenCalledTimes(1)
      await router.push('/expert/tasks')
      expect((await open()).element.value).toBe('25')
      await router.push('/expert/tasks')
      auth.setSession('second', { id: 'two', role: 'expert', displayName: null })
      expect((await open()).element.value).toBe('1')
      expect(api.getMaterials).toHaveBeenCalledTimes(3)
    } finally {
      auth.clearSession()
    }
  })

  it('can retry a failed PDF renderer using the authorized blob without losing the form', async () => {
    openPdf.mockImplementationOnce(() => { throw new Error('unable to parse') })
    const { wrapper } = await mountPage()
    await vi.waitFor(() => expect(wrapper.find('#review-document [role="alert"]').exists()).toBe(true))
    expect(wrapper.get('#review-document a[target="_blank"]').attributes('href')).toBe('blob:paper-b')
    await wrapper.get('#review-document [role="alert"] button').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('[aria-label="PDF 物理页码"]').attributes('max')).toBe('48'))
    expect(api.getFileContent).toHaveBeenCalledTimes(1)
    expect(wrapper.get('textarea[name="overallComment"]').element).toHaveProperty('value', score.overallComment)
  })

  it.each(['/expert/review', '/expert/review?task_id=missing', '/expert/review?task_id=b&task_id=a'])(
    'does not fall back to another task for %s', async (path) => {
      const { wrapper } = await mountPage(path)
      expect(wrapper.findComponent(ReviewFormPane).exists()).toBe(false)
      expect(api.getReviewDraft).not.toHaveBeenCalled()
      expect(api.getMaterials).not.toHaveBeenCalled()
      expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    },
  )

  it.each(['INVITED', 'REJECTED', 'CANCELLED'])('does not edit a %s task', async (status) => {
    api.listExpertTasks.mockResolvedValue([{ ...rows[1], status }])
    const { wrapper } = await mountPage()
    expect(wrapper.findComponent(ReviewFormPane).exists()).toBe(false)
    expect(api.getMaterials).not.toHaveBeenCalled()
  })

  it('opens the editable correction ahead of the submitted form without restoring paper access', async () => {
    api.listExpertTasks.mockResolvedValue([{ ...rows[0], correction_required: true }])
    api.getTaskCorrections.mockResolvedValue({ current_payload: score, requests: [
      { id: 'req', task_id: 'a', status: 'APPROVED', version: 2, notes: [] },
    ] })
    const { wrapper } = await mountPage('/expert/review?task_id=a')
    expect(wrapper.findAllComponents(ReviewFormPane)).toHaveLength(1)
    expect(wrapper.getComponent(ReviewFormPane).props('locked')).toBe(false)
    await wrapper.get('[data-show-original]').trigger('click')
    expect(wrapper.get('textarea[name="overallComment"]:disabled').element).toHaveProperty('value', '正式意见 A')
    expect(wrapper.get('textarea[name="overallComment"]:enabled').element).toHaveProperty('value', score.overallComment)
    expect(api.getMaterials).not.toHaveBeenCalled()
  })

  it('shows formal submitted opinions read-only without requesting the paper', async () => {
    const { wrapper } = await mountPage('/expert/review?task_id=a')
    expect(api.getReviewResult).toHaveBeenCalledWith('a')
    expect(api.getReviewDraft).not.toHaveBeenCalled()
    expect(api.getMaterials).not.toHaveBeenCalled()
    expect(wrapper.get('textarea[name="overallComment"]').element).toHaveProperty('value', '正式意见 A')
    expect(wrapper.getComponent(ReviewFormPane).props('locked')).toBe(true)
    expect(wrapper.text().match(/已锁定/g)).toHaveLength(1)
    expect(wrapper.get('a[href="#review-corrections"]').text()).toContain('更正')
    expect(wrapper.get('#review-corrections').attributes('aria-label')).toBe('正式结果更正')
    expect(wrapper.find('[data-action="open-correction-dialog"]').exists()).toBe(false)
  })

  it('removes the old PDF and ignores a stale draft when the route changes', async () => {
    let resolveDraft!: (value: typeof score) => void
    api.getReviewDraft.mockReturnValueOnce(new Promise(resolve => { resolveDraft = resolve }))
    const { wrapper, router } = await mountPage()
    await router.push('/expert/review?task_id=a')
    await flushPromises()
    resolveDraft(score)
    await flushPromises()
    expect(wrapper.get('textarea[name="overallComment"]').element).toHaveProperty('value', '正式意见 A')
    expect(wrapper.find('iframe, #review-document .surface, #review-document a[target="_blank"]').exists()).toBe(false)
  })

  it('checks only the open file, then drops the PDF, confirmation and editor on passive revocation', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      const { wrapper } = await mountPage()
      await wrapper.get('[name="overallComment"]').setValue('核验不覆盖评语')
      window.dispatchEvent(new Event('focus'))
      await flushPromises()
      expect(api.getMaterials).toHaveBeenCalledTimes(2)
      expect(api.getFileContent).toHaveBeenCalledTimes(1)
      expect(api.getReviewDraft).toHaveBeenCalledTimes(1)
      expect(wrapper.get('[name="overallComment"]').element).toHaveProperty('value', '核验不覆盖评语')
      wrapper.getComponent(ReviewFormPane).vm.$emit('submit', score)
      await flushPromises()
      expect(wrapper.find('[data-action="confirm-submit-review"]').exists()).toBe(true)
      api.getMaterials.mockRejectedValueOnce({ response: { status: 404 } })
      vi.advanceTimersByTime(30_000)
      await flushPromises()
      expect(wrapper.text()).toContain('任务状态或权限已变更')
      expect(wrapper.find('#review-document, [data-action="confirm-submit-review"], textarea').exists()).toBe(false)
      expect(revokeUrl).toHaveBeenCalledWith('blob:paper-b')
      vi.advanceTimersByTime(30_000)
      expect(api.getMaterials).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['timeout', 'submitted'])('closes a revoked reader before the final response (%s) and checks status only', async outcome => {
    const { wrapper } = await mountPage()
    let settle!: () => void
    api.submitFinalReview.mockReturnValueOnce(new Promise((resolve, reject) => {
      settle = () => outcome === 'timeout' ? reject(new Error('提交超时')) : resolve({})
    }))
    wrapper.getComponent(ReviewFormPane).vm.$emit('submit', score)
    await flushPromises()
    await wrapper.get('[data-action="confirm-submit-review"]').trigger('click')
    await flushPromises()
    expect(api.submitFinalReview).toHaveBeenCalledOnce()
    if (outcome === 'timeout') api.getMaterials.mockRejectedValueOnce({ response: { status: 404 } })
    else api.getMaterials.mockResolvedValueOnce({ task_id: 'b', files: [] })
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    const editor = '#review-document, [data-action="confirm-submit-review"], textarea'
    expect(wrapper.find(editor).exists()).toBe(false)
    expect(revokeUrl).toHaveBeenCalledWith('blob:paper-b')

    if (outcome === 'submitted') api.listExpertTasks.mockResolvedValueOnce([{ ...rows[1], status: 'SUBMITTED' }])
    settle()
    await flushPromises()
    expect(api.listExpertTasks).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain(outcome === 'timeout' ? '核对提交结果' : '评阅意见已提交')
    expect(wrapper.find(editor).exists()).toBe(false)
    expect(api.getReviewDraft).toHaveBeenCalledOnce()
    expect(api.getFileContent).toHaveBeenCalledOnce()
    expect(api.submitFinalReview).toHaveBeenCalledOnce()
  })

  it('stops editing if the file request itself loses access', async () => {
    api.getFileContent.mockRejectedValueOnce({ response: { status: 403 } })
    const { wrapper } = await mountPage()
    expect(wrapper.text()).toContain('任务状态或权限已变更')
    expect(wrapper.find('#review-document, textarea').exists()).toBe(false)
  })

  it('does not download a file from a mismatched materials response', async () => {
    api.getMaterials.mockResolvedValueOnce({ task_id: 'a', files: [{ file_id: 'file-a', purpose: 'anonymous' }] })
    const { wrapper } = await mountPage()
    expect(api.getFileContent).not.toHaveBeenCalled()
    expect(wrapper.find('iframe, #review-document .surface, #review-document a[target="_blank"]').exists()).toBe(false)
    expect(wrapper.find('[data-action="retry-materials"]').exists()).toBe(true)
  })

  it('shows a retry on file denial and releases the PDF when leaving', async () => {
    api.getFileContent.mockRejectedValueOnce(new Error('资源不存在或不可见'))
    const { wrapper, router } = await mountPage()
    expect(wrapper.find('iframe, #review-document .surface, #review-document a[target="_blank"]').exists()).toBe(false)
    api.getMaterials.mockResolvedValueOnce({ task_id: 'b', files: [
      { file_id: 'original', purpose: 'original' }, { file_id: 'fresh', purpose: 'anonymous' },
    ] })
    await wrapper.get('[data-action="retry-materials"]').trigger('click')
    await flushPromises()
    expect(api.getMaterials).toHaveBeenCalledTimes(2)
    expect(api.getMaterials.mock.calls[0]![1].aborted).toBe(true)
    expect(api.getFileContent).toHaveBeenCalledTimes(2)
    expect(api.getFileContent).toHaveBeenLastCalledWith('fresh', expect.objectContaining({ aborted: false }))
    expect(wrapper.find('#review-document .surface').exists()).toBe(true)
    await router.push('/expert/review?task_id=missing')
    await flushPromises()
    expect(revokeUrl).toHaveBeenCalledWith('blob:paper-b')
    expect(wrapper.find('iframe, #review-document .surface, #review-document a[target="_blank"]').exists()).toBe(false)
  })

  it('puts the selected task id on task-list links', async () => {
    const { wrapper } = await mountPage('/expert/tasks')
    expect(wrapper.get('[data-action="continue-review"]').attributes('href')).toBe('/expert/review?task_id=b')
  })

  it('shows the selected task group in the header even when the group is empty', async () => {
    const { wrapper } = await mountPage('/expert/tasks')
    const stage = () => wrapper.get('nav[aria-label="任务分组"] [aria-current="page"] b').text()
    expect(stage()).toBe('评阅中')

    await wrapper.get('[data-tab="SUBMITTED"]').trigger('click')
    expect(stage()).toBe('已完成')
    expect(wrapper.get('[data-expert-task]').text()).toContain('旧论文 A')

    await wrapper.get('[data-tab="CORRECTION_PENDING"]').trigger('click')
    expect(stage()).toBe('需要更正')
    expect(wrapper.get('[data-expert-task-table]').text()).toContain('当前分组暂无任务')
  })

  it('does not show an invented zero fee for real invitations', async () => {
    api.listExpertTasks.mockResolvedValue([{ ...rows[1], status: 'INVITED', allowed_actions: ['ACCEPT_TASK'] }])
    const { wrapper } = await mountPage('/expert/tasks')
    expect(wrapper.text()).not.toContain('费用')
    expect(wrapper.text()).not.toContain('¥ 0.00')
    await wrapper.get('[data-action="accept-task"]').trigger('click')
    expect(wrapper.text()).not.toContain('¥ 0.00')
  })
  it('refreshes the list after an invitation is reassigned during confirmation without replaying acceptance', async () => {
    const invitation = { ...rows[1], status: 'INVITED', allowed_actions: ['ACCEPT_TASK'] }
    api.listExpertTasks.mockResolvedValueOnce([invitation]).mockResolvedValue([{ ...invitation, id: 'c' }])
    api.acceptTask.mockRejectedValueOnce({ response: { status: 409, data: { code: 'STATE_TRANSITION_DENIED' } } })
    const { wrapper, router } = await mountPage('/expert/tasks')
    await wrapper.get('[data-action="accept-task"]').trigger('click')
    await wrapper.get('[data-action="confirm-accept-task"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="dialog"], [data-expert-task="b"]').exists()).toBe(false)
    expect(wrapper.find('[data-expert-task="c"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('邀请状态已变更')
    expect(api.acceptTask).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.path).toBe('/expert/tasks')
  })

  it('accepts and opens the exact invited task', async () => {
    api.listExpertTasks.mockResolvedValue([{ ...rows[1], status: 'INVITED', allowed_actions: ['ACCEPT_TASK'], review_days: 5 }])
    const { wrapper, router } = await mountPage('/expert/tasks')
    await wrapper.get('[data-action="accept-task"]').trigger('click')
    expect(wrapper.text()).toContain('接单后 5 个自然日')
    await wrapper.get('[data-action="confirm-accept-task"]').trigger('click')
    await flushPromises()
    expect(api.acceptTask).toHaveBeenCalledWith('b')
    expect(router.currentRoute.value.query.task_id).toBe('b')
  })

  it('focuses the safe choice and restores the opener after cancelling final submission', async () => {
    const { wrapper } = await mountPage()
    document.body.append(wrapper.element)
    const opener = wrapper.get<HTMLButtonElement>('[data-action="save-review-draft"]').element
    opener.focus()
    wrapper.getComponent(ReviewFormPane).vm.$emit('submit', score)
    await flushPromises()
    const cancel = wrapper.get('[data-action="cancel-submit-review"]')
    expect(document.activeElement).toBe(cancel.element)
    await cancel.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(document.activeElement).toBe(opener)
    expect(api.submitFinalReview).not.toHaveBeenCalled()
  })

  it('starts without an implied recommendation and displays an existing custom one', async () => {
    api.getReviewDraft.mockResolvedValueOnce({ revision: 0 })
    const { wrapper, router } = await mountPage()
    const choice = () => wrapper.get<HTMLSelectElement>('[name="recommendation"]').element
    expect(choice().value).toBe('')
    expect(choice().selectedOptions[0]?.textContent).toContain('未填写')
    await router.push('/expert/review?task_id=a')
    await flushPromises()
    expect(choice().selectedOptions[0]?.textContent).toBe(score.recommendation)
    await router.push('/expert/review?task_id=b')
    await flushPromises()
    await wrapper.get('[name="recommendation"]').setValue('建议通过')
    expect(choice().value).toBe('建议通过')
    expect([...choice().options].map(option => option.value)).toContain(score.recommendation)
  })

  it('keeps the final receipt through read failures and retries without reopening the editor', async () => {
    const { wrapper } = await mountPage()
    api.submitFinalReview.mockResolvedValueOnce({})
    api.listExpertTasks.mockRejectedValueOnce(new Error('读取中断'))
    wrapper.getComponent(ReviewFormPane).vm.$emit('submit', score)
    await flushPromises()
    await wrapper.get('[data-action="confirm-submit-review"]').trigger('click')
    await flushPromises()
    const retry = async () => {
      expect(wrapper.get('[role="alert"]').text()).toContain('评阅意见已提交')
      expect(wrapper.find('textarea').exists()).toBe(false)
      await wrapper.get('[data-action="retry-review-rules"]').trigger('click')
      await flushPromises()
    }
    await retry() // A lagging task list still reports IN_REVIEW.
    api.listExpertTasks.mockResolvedValue([{ ...rows[1], status: 'SUBMITTED' }])
    await retry()
    expect(wrapper.getComponent(ReviewFormPane).props('locked')).toBe(true)
    expect(api.submitFinalReview).toHaveBeenCalledOnce()
    expect(api.getReviewDraft).toHaveBeenCalledOnce()
  })

  it('submits only the selected task and reloads its formal result', async () => {
    const { wrapper } = await mountPage()
    api.listExpertTasks.mockResolvedValue([{ ...rows[1], status: 'SUBMITTED' }, rows[0]])
    api.getReviewResult.mockResolvedValue({ ...score, overallComment: '正式意见 B' })
    const ack = { payload_hash: 'a'.repeat(64), rule_version: 'v1', codes: ['SHORT_OVERALL'] }
    wrapper.getComponent(ReviewFormPane).vm.$emit('submit', score, ack)
    await flushPromises()
    await wrapper.get('[data-action="confirm-submit-review"]').trigger('click')
    await flushPromises()
    expect(api.submitFinalReview).toHaveBeenCalledWith('b', score, ack, 4, expect.any(String))
    expect(wrapper.getComponent(ReviewFormPane).props('locked')).toBe(true)
    expect(wrapper.get('textarea[name="overallComment"]').element).toHaveProperty('value', '正式意见 B')
    expect(wrapper.find('iframe, #review-document .surface, #review-document a[target="_blank"]').exists()).toBe(false)
    expect(revokeUrl).toHaveBeenCalledWith('blob:paper-b')
  })

  it('ignores a file response that arrives after changing tasks', async () => {
    let resolveFile!: (value: Blob) => void
    api.getFileContent.mockReturnValueOnce(new Promise(resolve => { resolveFile = resolve }))
    const { wrapper, router } = await mountPage()
    const signal = api.getFileContent.mock.calls[0]![1]
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(signal.aborted).toBe(false)
    await router.push('/expert/review?task_id=a')
    await flushPromises()
    expect(signal.aborted).toBe(true)
    resolveFile(new Blob(['old'], { type: 'application/pdf' }))
    await flushPromises()
    expect(createUrl).not.toHaveBeenCalled()
    expect(wrapper.find('iframe, #review-document .surface, #review-document a[target="_blank"]').exists()).toBe(false)
  })

  it('does not autosave the old form into a new task with no saved draft', async () => {
    const { wrapper, router } = await mountPage()
    await wrapper.get('textarea[name="overallComment"]').setValue('旧任务未保存输入')
    api.getReviewDraft.mockResolvedValue({revision: 0})
    api.listExpertTasks.mockResolvedValue([...rows, { ...rows[1], id: 'c' }])
    await router.push('/expert/review?task_id=c')
    await flushPromises()
    expect(wrapper.get('textarea[name="overallComment"]').element).toHaveProperty('value', '')
    await new Promise(resolve => setTimeout(resolve, 900))
    expect(api.saveReviewDraft.mock.calls.map(c => c[0])).toEqual(['b'])
  })

  it('does not let a late post-submit refresh dismiss another task confirmation', async () => {
    const { wrapper, router } = await mountPage()
    let resolveRefresh!: (value: typeof rows) => void
    api.listExpertTasks.mockReturnValueOnce(new Promise(resolve => { resolveRefresh = resolve }))
      .mockResolvedValue([...rows, { ...rows[1], id: 'c' }])
    wrapper.getComponent(ReviewFormPane).vm.$emit('submit', score)
    await flushPromises()
    await wrapper.get('[data-action="confirm-submit-review"]').trigger('click')
    await flushPromises()
    await router.push('/expert/review?task_id=c')
    await flushPromises()
    wrapper.getComponent(ReviewFormPane).vm.$emit('submit', score)
    await flushPromises()
    expect(wrapper.find('[data-action="confirm-submit-review"]').exists()).toBe(true)
    resolveRefresh([{ ...rows[1], status: 'SUBMITTED' }])
    await flushPromises()
    expect(wrapper.find('[data-action="confirm-submit-review"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('最终意见已提交并锁定。')
    expect(wrapper.find('a[href="#review-corrections"]').exists()).toBe(false)
  })

})

it('shows the effective deadline and lets the expert save an overdue review', async () => {
  api.listExpertTasks.mockResolvedValue([{ ...rows[1], deadline:{review_due_at:'2026-01-15T02:30:00Z',overdue:true} }])
  const { wrapper } = await mountPage()
  expect(wrapper.get('[data-overdue-warning]').text()).toContain('仍可保存')
  expect(wrapper.get('[data-review-deadline]').text()).toContain('10:30')
  wrapper.getComponent(ReviewFormPane).vm.$emit('save',score)
  await flushPromises()
  expect(api.saveReviewDraft).toHaveBeenCalledWith('b',score,4)
})

it('allows explicit logout after a failed save without silently discarding edits', async () => {
  const { wrapper, router } = await mountPage()
  api.saveReviewDraft.mockRejectedValue(new Error('离线'))
  await wrapper.get('textarea[name="overallComment"]').setValue('尚未保存')
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  try {
    await router.push('/login')
    expect(router.currentRoute.value.path).toBe('/expert/review')
    await router.push('/login')
    expect(router.currentRoute.value.path).toBe('/login')
    expect(confirm).toHaveBeenCalledTimes(2)
  } finally { confirm.mockRestore() }
})

it('flushes the last edit on immediate exit and waits for the server', async () => {
  let ack!: (value: { revision: number }) => void
  api.saveReviewDraft.mockReturnValueOnce(new Promise(resolve => { ack = resolve }))
  const { wrapper, router } = await mountPage()
  await wrapper.get('textarea[name="overallComment"]').setValue('最后一字')
  await wrapper.get('[data-action="exit-review"]').trigger('click')
  await flushPromises()
  expect(api.saveReviewDraft).toHaveBeenCalledWith('b', expect.objectContaining({overallComment:'最后一字'}), 4)
  expect(router.currentRoute.value.path).toBe('/expert/review')
  ack({revision: 5})
  await flushPromises()
  expect(router.currentRoute.value.path).toBe('/expert/tasks')
})

it('coalesces edits behind one pending save and guards browser back, route updates and hard reload', async () => {
  let ack!: (value: { revision: number }) => void
  api.saveReviewDraft.mockReturnValueOnce(new Promise(resolve => { ack = resolve }))
    .mockRejectedValueOnce(new Error('网络中断')).mockResolvedValueOnce({revision: 6})
  const { wrapper, router } = await mountPage('/expert/tasks')
  await router.push('/expert/review?task_id=b')
  await flushPromises()
  await wrapper.get('textarea[name="overallComment"]').setValue('最早')
  await wrapper.get('[data-action="save-review-draft"]').trigger('click')
  await wrapper.get('textarea[name="overallComment"]').setValue('中间')
  await wrapper.get('textarea[name="overallComment"]').setValue('完整保留')
  await wrapper.get('textarea[name="strengths"]').setValue('还有优点')
  const before = new Event('beforeunload', {cancelable:true})
  window.dispatchEvent(before)
  expect(before.defaultPrevented).toBe(true)
  router.back()
  await flushPromises()
  expect(api.saveReviewDraft).toHaveBeenCalledTimes(1)
  ack({revision:5})
  await flushPromises()
  expect(api.saveReviewDraft).toHaveBeenCalledTimes(2)
  expect(api.saveReviewDraft.mock.calls[1]).toEqual(['b',expect.objectContaining({overallComment:'完整保留', strengths:'还有优点'}),5])
  expect(router.currentRoute.value.query.task_id).toBe('b')
  expect(wrapper.get('textarea[name="overallComment"]').element).toHaveProperty('value','完整保留')
  expect(wrapper.text()).toContain('重试')
  await router.push('/expert/review?task_id=a')
  await flushPromises()
  expect(api.saveReviewDraft.mock.calls[2]).toEqual(api.saveReviewDraft.mock.calls[1])
  expect(router.currentRoute.value.query.task_id).toBe('a')
  const clean = new Event('beforeunload',{cancelable:true})
  window.dispatchEvent(clean)
  expect(clean.defaultPrevented).toBe(false)
})

it('preserves every local field on conflict and only rebases after the expert compares the remote draft', async () => {
  api.saveReviewDraft.mockRejectedValueOnce({response:{status:409,data:{code:'VERSION_CONFLICT',data:{current_revision:7}}}})
    .mockResolvedValueOnce({revision:8})
  const { wrapper, router } = await mountPage()
  await wrapper.get('[name="evaluations.innovation"]').setValue('保留分项评价')
  await wrapper.get('[name="innovation"]').setValue(19)
  await wrapper.get('[name="overallComment"]').setValue('本地总体意见')
  await wrapper.get('[data-action="exit-review"]').trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query.task_id).toBe('b')
  expect(wrapper.get('[name="evaluations.innovation"]').element).toHaveProperty('value','保留分项评价')
  expect(wrapper.get('[name="innovation"]').element).toHaveProperty('value','19')
  api.getReviewDraft.mockResolvedValueOnce({...score, overallComment:'其他窗口的更新',revision:7})
  await wrapper.get('[data-action="compare-review-draft"]').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('其他窗口的更新')
  expect(api.saveReviewDraft).toHaveBeenCalledTimes(1)
  await wrapper.get('[data-action="save-compared-review"]').trigger('click')
  await flushPromises()
  expect(api.saveReviewDraft.mock.calls[1]).toEqual(['b',expect.objectContaining({
    overallComment:'本地总体意见', innovation:19, evaluations:{innovation:'保留分项评价'},
  }),7])
})

it('replays an unacknowledged write before sending newer edits and serializes final with its ACK', async () => {
  let confirm!: (value: {revision:number}) => void
  api.saveReviewDraft.mockRejectedValueOnce(new Error('响应中断')).mockResolvedValueOnce({revision:5})
    .mockReturnValueOnce(new Promise(resolve => {confirm = resolve}))
  const { wrapper } = await mountPage()
  await wrapper.get('[name="overallComment"]').setValue('未收到回执')
  await wrapper.get('[data-action="save-review-draft"]').trigger('click')
  await flushPromises()
  expect(wrapper.get('[data-action="retry-draft"]').text()).toContain('重试保存')
  await wrapper.get('[name="overallComment"]').setValue('最新意见')
  expect(wrapper.find('[data-action="retry-draft"]').exists()).toBe(false)
  const updated = {...score, overallComment:'最新意见'}
  const ack = {payload_hash:'a'.repeat(64), rule_version:'v1', codes:[]}
  wrapper.getComponent(ReviewFormPane).vm.$emit('submit', updated, ack)
  await flushPromises()
  await wrapper.get('[data-action="confirm-submit-review"]').trigger('click')
  await flushPromises()
  expect(api.saveReviewDraft.mock.calls[1]).toEqual(api.saveReviewDraft.mock.calls[0])
  expect(api.saveReviewDraft.mock.calls[2]).toEqual(['b',expect.objectContaining({overallComment:'最新意见'}),5])
  expect(api.submitFinalReview).not.toHaveBeenCalled()
  api.submitFinalReview.mockRejectedValueOnce(new Error('提交响应中断')).mockResolvedValueOnce({})
  confirm({revision:6})
  await flushPromises()
  expect(api.submitFinalReview.mock.calls[0]).toEqual(['b',updated,ack,6,expect.any(String)])
  await wrapper.get('[data-action="confirm-submit-review"]').trigger('click')
  await flushPromises()
  expect(api.submitFinalReview.mock.calls[1]).toEqual(api.submitFinalReview.mock.calls[0])
})


it('does not send queued expert text or process an old receipt after an identity switch', async () => {
  const { wrapper } = await mountPage()
  let ack!: (receipt:{revision:number}) => void
  api.saveReviewDraft.mockReturnValueOnce(new Promise(resolve => { ack = resolve }))
  await wrapper.get('[name="overallComment"]').setValue('原专家的意见')
  await wrapper.get('[data-action="save-review-draft"]').trigger('click')
  await wrapper.get('[name="strengths"]').setValue('仅留在原窗口')
  api.listExpertTasks.mockResolvedValue([])
  const auth = useAuthStore()
  auth.setSession('new', {id:'other', role:'expert', displayName:null})
  await flushPromises()
  ack({revision:5})
  await flushPromises()
  expect(api.saveReviewDraft).toHaveBeenCalledTimes(1)
  expect(wrapper.findComponent(ReviewFormPane).exists()).toBe(false)
  expect(wrapper.text()).not.toContain('原专家的意见')
  expect(wrapper.text()).not.toContain('草稿已保存')
  auth.clearSession()
})

it('can save a corrected field after the server explicitly rejected the previous input', async () => {
  api.saveReviewDraft.mockRejectedValueOnce({response:{status:422,data:{code:'VALIDATION_FAILED'}}})
    .mockResolvedValueOnce({revision:5})
  const {wrapper} = await mountPage()
  await wrapper.get('[name="innovation"]').setValue('3.5')
  await wrapper.get('[data-action="save-review-draft"]').trigger('click')
  await flushPromises()
  await wrapper.get('[name="innovation"]').setValue('4')
  await wrapper.get('[data-action="save-review-draft"]').trigger('click')
  await flushPromises()
  expect(api.saveReviewDraft.mock.calls[1]).toEqual(['b',expect.objectContaining({innovation:4}),4])
  expect(api.saveReviewDraft).toHaveBeenCalledTimes(2)
})

it.each([799,801])('exiting %i ms after input sends exactly one confirmed snapshot',async elapsed=>{
  const {wrapper,router}=await mountPage()
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout']})
  try {
    let ack!: (value:{revision:number})=>void
    api.saveReviewDraft.mockReturnValueOnce(new Promise(resolve=>{ack=resolve}))
    await wrapper.get('textarea[name="overallComment"]').setValue('防抖边界正文')
    await vi.advanceTimersByTimeAsync(elapsed)
    expect(api.saveReviewDraft).toHaveBeenCalledTimes(elapsed<800?0:1)
    await wrapper.get('[data-action=exit-review]').trigger('click')
    await flushPromises()
    expect(api.saveReviewDraft).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.path).toBe('/expert/review')
    ack({revision:5}); await flushPromises()
    expect(router.currentRoute.value.path).toBe('/expert/tasks')
  } finally { vi.useRealTimers() }
})

it('keeps newer local edits when a lost acknowledgement is retried after another tab saved', async () => {
  api.saveReviewDraft.mockRejectedValueOnce(new Error('响应中断'))
    .mockRejectedValueOnce({response:{status:409,data:{code:'VERSION_CONFLICT',data:{current_revision:6}}}})
  const {wrapper,router} = await mountPage()
  const field = wrapper.get('[name="overallComment"]')
  await field.setValue('已发但回执丢失')
  await wrapper.get('[data-action="save-review-draft"]').trigger('click'); await flushPromises()
  await field.setValue('本地后来又输入')
  await wrapper.get('[data-action="exit-review"]').trigger('click'); await flushPromises()
  expect(api.saveReviewDraft.mock.calls[1]).toEqual(api.saveReviewDraft.mock.calls[0])
  expect(api.saveReviewDraft).toHaveBeenCalledTimes(2)
  expect(router.currentRoute.value.query.task_id).toBe('b')
  expect(field.element).toHaveProperty('value','本地后来又输入')
  expect(wrapper.text()).not.toContain('草稿已保存')
  api.getReviewDraft.mockResolvedValueOnce({...score,overallComment:'另一页签已提交的新版草稿',revision:6})
  await wrapper.get('[data-action="compare-review-draft"]').trigger('click'); await flushPromises()
  expect(wrapper.text()).toContain('另一页签已提交的新版草稿')
  expect(field.element).toHaveProperty('value','本地后来又输入')
  expect(api.saveReviewDraft).toHaveBeenCalledTimes(2)
})

it('keeps the expert extension open through submission and history reload, then updates the task', async () => {
  const review = { ...rows[1], deadline: { review_due_at: '2027-01-01T00:00:00Z', overdue: false } }
  const other = { ...review, id: 'c' }
  api.listExpertTasks.mockResolvedValueOnce([review, other])
    .mockResolvedValue([{ ...review, extension_status: 'PENDING' }, other])
  let submitted!: () => void, refreshed!: (items: unknown[]) => void
  const post = vi.spyOn(httpApi, 'post').mockReturnValue(new Promise<void>(resolve => { submitted = resolve }))
  const get = vi.spyOn(httpApi, 'get').mockResolvedValueOnce([])
    .mockReturnValueOnce(new Promise<unknown[]>(resolve => { refreshed = resolve }))
  const { wrapper } = await mountPage('/expert/tasks')
  try {
    const row = wrapper.get('[data-expert-task="b"]')
    const toggle = row.get<HTMLButtonElement>('[data-action="extensions"]')
    await toggle.trigger('click')
    await flushPromises()
    await row.get('[type=datetime-local]').setValue('2099-02-03T09:00')
    await row.get('form input[maxlength]').setValue('补核试验')
    await row.get('form').trigger('submit')
    await toggle.trigger('click')
    expect(row.find('[data-extension-panel]').exists()).toBe(true)
    expect(wrapper.get<HTMLButtonElement>('[data-tab="SUBMITTED"]').element.disabled).toBe(true)
    submitted()
    await flushPromises()
    expect(toggle.element.disabled).toBe(true)
    await wrapper.get('[data-expert-task="c"] [data-action="extensions"]').trigger('click')
    refreshed([{ status: 'PENDING', actionable: true }])
    await flushPromises()
    expect(row.text()).toContain('延期申请已提交')
    expect(row.text()).toContain('延期待审')
    expect(toggle.element.disabled).toBe(false)
    expect(api.listExpertTasks).toHaveBeenCalledTimes(2)
    expect(post).toHaveBeenCalledOnce()
  } finally { wrapper.unmount(); get.mockRestore(); post.mockRestore() }
})

it('separates overdue invitations from overdue reviews and keeps an extension on its own row', async () => {
  const due = '2026-01-15T02:30:00Z'
  const review = { ...rows[1], deadline: { review_due_at: due, overdue: true } }
  const input = [
    { id: 'i', status: 'INVITED', deadline: { accept_due_at: due, overdue: true }, allowed_actions: ['ACCEPT_TASK'] },
    { ...review, extension_status: 'REJECTED' },
    { ...review, id: 'c', extension_status: 'PENDING' },
  ]
  api.listExpertTasks.mockResolvedValue(input)
  const rec = { id:'r', task_id:'b', original_due_at:due, requested_due_at:'2099-01-15T01:00:00Z', requested_at:due }
  const history = vi.spyOn(httpApi, 'get')
    .mockResolvedValueOnce([{ ...rec, status:'REJECTED' }])
    .mockResolvedValueOnce([{ ...rec, status:'PENDING', actionable:true }])
    .mockResolvedValue([{ ...rec, task_id:'c', status:'PENDING', actionable:true }])
  const submit = vi.spyOn(httpApi, 'post').mockResolvedValue({})
  try {
    const { wrapper } = await mountPage('/expert/tasks')
    expect(wrapper.get('[data-expert-task="i"]').text()).toContain('接单已逾期')
    const filter = wrapper.get('select[aria-label="跟进情况"]')
    await filter.setValue('REJECTED')
    const row = wrapper.get('[data-expert-task="b"]')
    expect(row.text()).toContain('评阅已逾期')
    expect(row.text()).toContain('重新申请')
    expect(wrapper.find('[data-expert-task="c"]').exists()).toBe(false)
    await row.get('[data-action="extensions"]').trigger('click')
    await flushPromises()
    const panel = row.getComponent(ExtensionPanel)
    expect(panel.props('taskId')).toBe('b')
    expect(panel.props('dueIso')).toBe(due)
    api.listExpertTasks.mockResolvedValue([{ ...review, extension_status:'PENDING' }, input[2]])
    await panel.get('[type=datetime-local]').setValue('2099-01-15T09:00')
    await panel.get('form input[maxlength]').setValue('需要核对实验')
    await panel.get('form').trigger('submit')
    await flushPromises()
    expect(submit.mock.calls[0]?.[0]).toBe('/expert/tasks/b/extensions')
    expect(row.text()).toContain('延期申请已提交')
    expect(row.text()).toContain('延期待审')
    await wrapper.get('[data-expert-task="c"] [data-action="extensions"]').trigger('click')
    await flushPromises()
    expect(row.findComponent(ExtensionPanel).exists()).toBe(false)
    expect(wrapper.getComponent(ExtensionPanel).props('taskId')).toBe('c')
    expect(wrapper.text()).not.toContain('延期申请已提交')
    api.listExpertTasks.mockResolvedValue([{ ...review, id: 'c', extension_status:'APPROVED', deadline: {review_due_at: due, overdue: false} }])
    await wrapper.get('button[aria-label="刷新任务"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('延期获批')
    expect(wrapper.find('[data-overdue-tag]').exists()).toBe(false)
  } finally { history.mockRestore(); submit.mockRestore() }
})

it('searches all my task groups by anonymous number or title', async () => {
  api.listExpertTasks.mockResolvedValue(rows.map(row => ({ ...row, anonymous_id: 'ANON-' + row.id })))
  const { wrapper } = await mountPage('/expert/tasks')
  const input = wrapper.get('input[type="search"]')
  await input.setValue('anon-a')
  expect(wrapper.get('[data-tab="SUBMITTED"] [data-tab-count]').text()).toBe('1')
  expect(wrapper.get('[data-tab="IN_REVIEW"] [data-tab-count]').text()).toBe('0')
  expect(wrapper.text()).toContain('旧论文 A')
  await input.setValue('论文 B')
  expect(wrapper.text()).toContain('论文 B')
  expect(wrapper.text()).not.toContain('旧论文 A')
  expect(api.listExpertTasks).toHaveBeenCalledTimes(1)
  await wrapper.get('button[aria-label="刷新任务"]').trigger('click')
  await flushPromises()
  expect(api.listExpertTasks).toHaveBeenCalledTimes(2)
  expect(input.element).toHaveProperty('value', '论文 B')
  expect(wrapper.get('[data-tab="IN_REVIEW"]').attributes('aria-current')).toBe('page')
  await input.setValue('没有这篇')
  expect(wrapper.get('[data-tab="IN_REVIEW"] [data-tab-count]').text()).toBe('0')
  expect(wrapper.find('[data-expert-task]').exists()).toBe(false)
})

it('moves focus between the score form and overall comment without saving', async () => {
  const { wrapper } = await mountPage()
  const field = wrapper.get('textarea[name="overallComment"]').element
  const focus = vi.spyOn(field, 'focus')
  await wrapper.get('[data-jump-comment]').trigger('click')
  expect(focus).toHaveBeenCalled()
  expect(api.saveReviewDraft).not.toHaveBeenCalled()
})

it('leaves the confirmation dialog for a new check when the server rejects the old receipt', async () => {
  const { wrapper } = await mountPage()
  api.submitFinalReview.mockRejectedValueOnce({ response: { status: 409, data: { code: 'CHECK_ACK_REQUIRED' } } })
  wrapper.getComponent(ReviewFormPane).vm.$emit('submit', score, { payload_hash:'a'.repeat(64), rule_version:'v1', codes:[] })
  await flushPromises()
  await wrapper.get('[data-action="confirm-submit-review"]').trigger('click')
  await flushPromises()
  expect(wrapper.find('[data-action="confirm-submit-review"]').exists()).toBe(false)
  expect(wrapper.get('.review-checks').text()).toContain('重新检查')
  expect(wrapper.get<HTMLTextAreaElement>('[name="overallComment"]').element.value).toBe(score.overallComment)
})
