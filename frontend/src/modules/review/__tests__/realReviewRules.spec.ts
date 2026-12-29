import { createPinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  listExpertTasks: vi.fn(), getReviewRules: vi.fn(), getReviewDraft: vi.fn(), getReviewResult: vi.fn(),
  getMaterials: vi.fn(), getFileContent: vi.fn(), saveReviewDraft: vi.fn(), getReviewChecks: vi.fn(),
}))
vi.mock('@/api/expertTasks', () => api)
vi.mock('@/api/review', () => api)
vi.mock('@/api/reviewChecks', () => api)
vi.mock('@/api/files', () => api)

import ReviewWorkspacePage from '../pages/ReviewWorkspacePage.vue'
import ReviewFormPane from '../components/ReviewFormPane.vue'
import RealAnonymousDocumentPane from '../components/RealAnonymousDocumentPane.vue'
import ScoreDimensionInput from '../components/ScoreDimensionInput.vue'

enableAutoUnmount(afterEach)

const rule = {
  version: 'pilot-single-v1', required_experts: 1, mode: 'sum_dimensions',
  dimensions: [
    { key: 'topicValue', label: '选题价值', max_score: 15 },
    { key: 'literatureTheory', label: '文献与理论基础', max_score: 15 },
    { key: 'methodology', label: '研究方法', max_score: 20 },
    { key: 'innovation', label: '创新性', max_score: 25 },
    { key: 'writingStandards', label: '写作与学术规范', max_score: 10 },
    { key: 'resultsWorkload', label: '研究成果与工作量', max_score: 15 },
  ],
  bands: [],
}

async function page() {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/expert/review', component: ReviewWorkspacePage },
    { path: '/expert/tasks', component: { template: '<main />' } },
  ] })
  await router.push('/expert/review?task_id=a')
  const wrapper = mount(RouterView, { global: {
    plugins: [createPinia(), router],
    stubs: { PortalLayout: { template: '<div><slot/><slot name="modal"/></div>' }, RealAnonymousDocumentPane: true },
  } })
  await flushPromises()
  return { wrapper, router }
}

beforeEach(() => {
  vi.stubEnv('VITE_DEMO_MODE', 'false')
  vi.resetAllMocks()
  api.listExpertTasks.mockResolvedValue([
    { id: 'a', status: 'IN_REVIEW', anonymous_title: '论文甲', allowed_actions: ['CONTINUE_REVIEW'] },
    { id: 'b', status: 'IN_REVIEW', anonymous_title: '论文乙', allowed_actions: ['CONTINUE_REVIEW'] },
  ])
  api.getReviewDraft.mockResolvedValue({ revision: 0 })
  api.getReviewResult.mockResolvedValue({})
  api.getReviewRules.mockResolvedValue(rule)
  api.getMaterials.mockResolvedValue({ task_id: 'a', files: [] })
})

it('renders the server rule version and dimensions, not the demo labels', async () => {
  const { wrapper } = await page()
  expect(api.getReviewRules).toHaveBeenCalledWith('a')
  expect(wrapper.text()).toContain('pilot-single-v1')
  expect(wrapper.text()).toContain('研究方法')
  expect(wrapper.findAllComponents(ScoreDimensionInput)).toHaveLength(6)
})

it('preserves unscored dimensions and deliberate zeros on draft reload and invalidates checks when cleared', async () => {
  const { wrapper } = await page()
  const scores = wrapper.findAll<HTMLInputElement>('input[type="number"]')
  expect(scores.map(field => field.element.value)).toEqual(Array(6).fill(''))
  for (const name of ['overallComment', 'mainIssues', 'revisionAdvice']) {
    await wrapper.get(`[name="${name}"]`).setValue('已核对')
  }
  await wrapper.get('[name="topicValue"]').setValue(0)
  api.saveReviewDraft.mockResolvedValueOnce({ revision: 1 })
  await wrapper.get('[data-action="save-review-draft"]').trigger('click')
  await flushPromises()
  const draft = api.saveReviewDraft.mock.calls[0]![1]
  expect(draft).toMatchObject({ topicValue: 0, innovation: null })
  api.getReviewDraft.mockResolvedValueOnce({ ...draft, revision: 1 })
  const { wrapper: restored } = await page()
  expect(restored.get('[name="topicValue"]').element).toHaveProperty('value', '0')
  expect(restored.get('[name="innovation"]').element).toHaveProperty('value', '')
  const submit = restored.get('[data-action="submit-final-review"]')
  expect(submit.attributes('disabled')).toBeDefined()
  for (const field of restored.findAll('input[type="number"]')) await field.setValue(0)
  api.getReviewChecks.mockResolvedValueOnce({ status: 'COMPLETE', payload_hash: 'hash', rule_version: 'v1',
    coverage: {}, findings: [] })
  await restored.get('[data-action="check-comments"]').trigger('click')
  await flushPromises()
  expect(submit.attributes('disabled')).toBeUndefined()
  await restored.get('[name="innovation"]').setValue('')
  expect(submit.attributes('disabled')).toBeDefined()
  await restored.get('[name="innovation"]').setValue(0)
  expect(submit.attributes('disabled')).toBeDefined()
})

it('uses the frozen weights for both individual and whole-form score errors', async () => {
  api.getReviewRules.mockResolvedValue({
    ...rule,
    dimensions: rule.dimensions.map(item =>
      ['innovation', 'topicValue'].includes(item.key) ? { ...item, max_score: 20 } : item),
  })
  const { wrapper } = await page()
  await wrapper.get('[name="innovation"]').setValue(21)
  expect(wrapper.get('[data-score-error]').text()).toContain('满分 20')
  expect(wrapper.get('[data-completeness]').text()).toContain('创新性分值应在 0–20 之间')
  await wrapper.get('[name="innovation"]').setValue(20)
  await wrapper.get('[name="topicValue"]').setValue(20)
  expect(wrapper.find('[data-score-error]').exists()).toBe(false)
  expect(wrapper.get('[data-completeness]').text()).not.toContain('分值')
})

it('keeps the form unavailable when rules fail instead of showing demo scores', async () => {
  api.getReviewRules.mockRejectedValue(new Error('规则加载失败'))
  const { wrapper } = await page()
  expect(wrapper.get('[role="alert"]').text()).toContain('规则加载失败')
  expect(wrapper.findComponent(ReviewFormPane).exists()).toBe(false)
})

it('retries the selected task rules after a load failure', async () => {
  api.getReviewRules.mockRejectedValueOnce(new Error('规则加载失败')).mockResolvedValueOnce(rule)
  const { wrapper } = await page()
  expect(wrapper.findComponent(ReviewFormPane).exists()).toBe(false)
  await wrapper.get('[data-action="retry-review-rules"]').trigger('click')
  await flushPromises()
  expect(api.getReviewRules).toHaveBeenCalledTimes(2)
  expect(wrapper.findComponent(ReviewFormPane).exists()).toBe(true)
})

it('discards a late rule response after switching tasks', async () => {
  let resolveOld!: (value: typeof rule) => void
  api.getReviewRules.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve })).mockResolvedValue(rule)
  const { wrapper, router } = await page()
  await router.push('/expert/review?task_id=b')
  await flushPromises()
  resolveOld({ ...rule, version: 'stale-v0' })
  await flushPromises()
  expect(wrapper.text()).toContain('论文乙')
  expect(wrapper.text()).not.toContain('stale-v0')
  expect(api.getReviewRules).toHaveBeenCalledWith('b')
})

it('releases the paper and allows leaving when the server refuses a reassigned draft', async () => {
  const { wrapper, router } = await page()
  expect(wrapper.findComponent(RealAnonymousDocumentPane).exists()).toBe(true)
  api.saveReviewDraft.mockRejectedValue({ response: { status: 409, data: { code: 'STATE_TRANSITION_DENIED' } } })
  await wrapper.get('[name="overallComment"]').setValue('改派前的修改')
  await wrapper.get('[data-action="save-review-draft"]').trigger('click')
  await flushPromises()
  expect(wrapper.findComponent(RealAnonymousDocumentPane).exists()).toBe(false)
  expect(wrapper.findComponent(ReviewFormPane).exists()).toBe(false)
  expect(wrapper.get('[role="alert"]').text()).toContain('无法继续评阅')
  expect(wrapper.find('[data-action="retry-review-rules"]').exists()).toBe(false)
  expect(wrapper.get('[role="alert"] a').attributes('href')).toBe('/expert/tasks')
  await router.push('/expert/tasks')
  expect(router.currentRoute.value.path).toBe('/expert/tasks')
  expect(api.saveReviewDraft).toHaveBeenCalledTimes(1)
})

it('preserves the form for validation errors and closes it on a denied comment check', async () => {
  const { wrapper } = await page()
  api.getReviewChecks
    .mockRejectedValueOnce({ response: { status: 422, data: { code: 'VALIDATION_FAILED' } } })
    .mockRejectedValueOnce({ response: { status: 404, data: { code: 'RESOURCE_NOT_FOUND' } } })
  await wrapper.get('[name="overallComment"]').setValue('保留我的评语')
  for (const field of wrapper.findAll('input[type="number"]')) await field.setValue(8)
  const check = wrapper.get('[data-action="check-comments"]')
  await check.trigger('click')
  await flushPromises()
  expect(wrapper.get('[name="overallComment"]').element).toHaveProperty('value', '保留我的评语')
  await check.trigger('click')
  await flushPromises()
  expect(wrapper.findComponent(RealAnonymousDocumentPane).exists()).toBe(false)
  expect(wrapper.findComponent(ReviewFormPane).exists()).toBe(false)
})

it('rechecks a visible task without losing edits on network failure or accepting a stale save', async () => {
  const { wrapper } = await page()
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  try {
    await wrapper.get('[name="overallComment"]').setValue('断网前的修改')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(api.listExpertTasks).toHaveBeenCalledTimes(1)
    expect(api.getMaterials).not.toHaveBeenCalled()
    visibility.mockReturnValue('visible')
    api.getMaterials.mockRejectedValueOnce(new Error('网络中断'))
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(api.getMaterials).toHaveBeenCalledTimes(1)
    expect(wrapper.findComponent(RealAnonymousDocumentPane).exists()).toBe(false)
    api.getMaterials.mockResolvedValueOnce({ task_id: 'a', files: [{ purpose: 'anonymous', file_id: 'f' }] })
    await wrapper.get('.load-error button').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(RealAnonymousDocumentPane).exists()).toBe(true)
    expect(wrapper.get('[name="overallComment"]').element).toHaveProperty('value', '断网前的修改')

    let saved!: (receipt: { revision: number }) => void
    api.saveReviewDraft.mockReturnValueOnce(new Promise(resolve => { saved = resolve }))
    await wrapper.get('[data-action="save-review-draft"]').trigger('click')
    // A cancelled task is hidden by the per-task materials endpoint.
    api.getMaterials.mockRejectedValueOnce({ response: { status: 404 } })
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    saved({ revision: 1 })
    await flushPromises()
    expect(wrapper.findComponent(RealAnonymousDocumentPane).exists()).toBe(false)
    expect(wrapper.findComponent(ReviewFormPane).exists()).toBe(false)
    expect(wrapper.text()).not.toContain('草稿已保存')
  } finally {
    visibility.mockRestore()
  }
})
