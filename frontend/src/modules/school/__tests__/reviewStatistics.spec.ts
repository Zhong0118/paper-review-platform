import { createPinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { schoolReviewStatistics } from '@/api/dashboard'
import { useAuthStore } from '@/stores/auth'
import ReviewStatisticsPage from '../pages/ReviewStatisticsPage.vue'

vi.mock('@/api/dashboard', () => ({ schoolReviewStatistics: vi.fn() }))

const row = {
  college_id: 'c1', college_name: '工学院', discipline_code: '0812', discipline_name: '计算机科学与技术',
  batch_id: 'spring', batch_code: 'S', batch_name: '春季',
  sent: 4, submitted: 4, waiting: 0, invited: 0, in_review: 0,
  published: 4, passed: 1, revision_required: 1, failed: 1,
}
const response = {
  as_of: '2026-12-28T00:00:00Z', start_date: null, end_date: null,
  analysis: [],
  rows: [row, { ...row, batch_id: 'fall', batch_code: 'F', batch_name: '秋季',
    college_id: 'c2', college_name: '理学院', sent: 2, submitted: 1, waiting: 1,
    published: 1, passed: 1, revision_required: 0, failed: 0 }],
}

it('按篇累计分数和满分，切换批次保留零分并提示分项缺失', async () => {
  const analysis = (batch_id: string, scored: number, score_sum: number, complete: number) => ({
    batch_id, scored, score_sum, complete,
    dimensions: [{ key: 'innovation', label: '创新性', max_score: 25, score_sum: complete * 20 }],
    bands: [{ min: 0, max: 59, count: scored - complete }, { min: 80, max: 89, count: complete }],
  })
  const api = vi.mocked(schoolReviewStatistics).mockClear().mockResolvedValueOnce({
    ...response, analysis: [analysis('spring', 3, 240, 3), analysis('fall', 1, 0, 0)],
  })
  const wrapper = await page()
  await wrapper.get('[data-axis="analysis"]').trigger('click')
  expect(wrapper.get('[aria-label="总分分布"]').text()).toContain('60 分')
  expect(wrapper.get('[aria-label="分项得分"]').text()).toContain('80%')
  await wrapper.get('select').setValue('fall')
  expect(wrapper.get('[aria-label="总分分布"]').text()).toContain('均分 0 分')
  expect(wrapper.get('[aria-label="分项得分"]').text()).toContain('暂无')
  expect(api).toHaveBeenCalledTimes(1)
  wrapper.unmount()
})
async function page() {
  const pinia = createPinia()
  useAuthStore(pinia).$patch({ user: { role: 'school_reviewer' } })
  const wrapper = mount(ReviewStatisticsPage, { global: {
    plugins: [pinia], stubs: {
      PortalLayout: { template: '<main><slot/></main>' },
      PresentationFrame: {
        props: ['subtitle', 'startDate'],
        template: '<aside>{{ subtitle }} {{ startDate }}<slot/><button class="exit" @click="$emit(\'close\')" /></aside>',
      },
    },
  } })
  await flushPromises()
  return wrapper
}

it('投屏保留已查询的日期与批次，翻页和退出不改变原统计', async () => {
  const api = vi.mocked(schoolReviewStatistics).mockClear().mockResolvedValueOnce(response)
  const wrapper = await page()
  await wrapper.get('select').setValue('spring')
  await wrapper.get('[aria-label="送出起日"]').setValue('2026-10-01')
  expect(wrapper.get('[aria-label="评审大屏"]').attributes('disabled')).toBeDefined()
  await wrapper.get('[aria-label="送出止日"]').setValue('2026-10-31')
  api.mockResolvedValueOnce({
    ...response, start_date: '2026-10-01', end_date: '2026-10-31',
    rows: [...response.rows, ...[2, 3, 4, 5].map(i => ({ ...row, college_id: 'c' + i, college_name: '学院' + i }))],
  })
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  await wrapper.get('[data-axis="analysis"]').trigger('click')
  await wrapper.get('[aria-label="评审大屏"]').trigger('click')
  const screen = wrapper.get('aside')
  expect(screen.text()).toContain('春季 2026-10-01')
  expect(screen.text()).not.toContain('理学院')
  expect(screen.get('[aria-label="学院进度"]').text()).toContain('33.3%')
  expect(screen.get('[aria-label="学科进度"]').text()).toContain('计算机科学与技术')
  expect(screen.get('[aria-label="分项得分"]').text()).toContain('暂无')
  const first = screen.get('[aria-label="学院进度"]').text()
  await screen.get('[aria-label="学院下一页"]').trigger('click')
  expect(screen.get('[aria-label="学院进度"]').text()).not.toEqual(first)
  await screen.get('.exit').trigger('click')
  expect(wrapper.find('aside').exists()).toBe(false)
  expect(wrapper.get('[data-axis="analysis"]').attributes('aria-pressed')).toBe('true')
  expect(api).toHaveBeenCalledTimes(2)
  wrapper.unmount()
})

it('日期切换后保留的批次和同名新批次分别标明代码', async () => {
  vi.mocked(schoolReviewStatistics).mockResolvedValueOnce({ ...response, rows: [row] })
    .mockResolvedValueOnce({ ...response, rows: [{ ...row, batch_id: 'other', batch_code: 'B' }] })
  const wrapper = await page()
  await wrapper.get('select').setValue('spring')
  for (const input of wrapper.findAll('input[type="date"]')) await input.setValue('2026-11-30')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(wrapper.get('option[value="spring"]').text()).toContain('春季（S）')
  expect(wrapper.get('option[value="other"]').text()).toContain('春季（B）')
  await wrapper.get('select').setValue('other')
  await wrapper.get('[aria-label="评审大屏"]').trigger('click')
  expect(wrapper.get('aside').text()).toContain('春季（B）')
  wrapper.unmount()
})

it('按明确结论篇数计算总通过率，切换学科、展开学院和筛批次均复用同一快照', async () => {
  const api = vi.mocked(schoolReviewStatistics).mockClear().mockResolvedValueOnce(response)
  const wrapper = await page()
  expect(wrapper.get('[aria-label="统计概览"]').text()).toContain('50%')
  expect(wrapper.findAll('tbody')).toHaveLength(2)
  await wrapper.get('button[data-axis="discipline"]').trigger('click')
  expect(wrapper.findAll('tbody')).toHaveLength(1)
  expect(wrapper.get('tbody').text()).toContain('计算机科学与技术')
  expect(wrapper.get('tbody').text()).toContain('50%')
  await wrapper.get('tbody button').trigger('click')
  expect(wrapper.get('tbody').text()).toContain('工学院')
  await wrapper.get('select').setValue('spring')
  expect(wrapper.get('tbody').text()).toContain('33.3%')
  expect(wrapper.get('tbody').text()).not.toContain('理学院')
  expect(api).toHaveBeenCalledTimes(1)
  wrapper.unmount()
})

it('没有正式结论显示破折号，日期校验失败不发请求，请求失败可重试并重置', async () => {
  const api = vi.mocked(schoolReviewStatistics).mockClear().mockResolvedValueOnce({
    ...response, rows: [{ ...row, published: 0, passed: 0, revision_required: 0, failed: 0 }],
  }).mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({
    ...response, rows: [], start_date: '2026-11-01', end_date: '2026-11-30',
  }).mockResolvedValueOnce(response)
  const wrapper = await page()
  expect(wrapper.get('[aria-label="统计概览"]').text()).toContain('—')
  await wrapper.get('[aria-label="送出起日"]').setValue('2026-11-01')
  await wrapper.get('form').trigger('submit')
  expect(wrapper.get('[role="alert"]').text()).toContain('日期')
  expect(api).toHaveBeenCalledTimes(1)
  await wrapper.get('[aria-label="送出止日"]').setValue('2026-11-30')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(wrapper.find('table').exists()).toBe(false)
  await wrapper.get('[role="alert"] button').trigger('click')
  await flushPromises()
  expect(api.mock.lastCall?.[0]).toEqual({ start_date: '2026-11-01', end_date: '2026-11-30' })
  expect(wrapper.text()).toContain('暂无')
  await wrapper.get('form').trigger('reset')
  await flushPromises()
  expect(wrapper.find('table').exists()).toBe(true)
  wrapper.unmount()
})
