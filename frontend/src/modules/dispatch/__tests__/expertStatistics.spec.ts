import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { platformExpertStatistics, platformGeography, type ExpertStatistics } from '@/api/dashboard'
import { useAuthStore } from '@/stores/auth'
import { appRoutes } from '@/router/routes'
import ExpertStatisticsPage from '../pages/ExpertStatisticsPage.vue'
import GeographyPage from '../pages/GeographyPage.vue'

vi.mock('@/api/dashboard', () => ({ platformExpertStatistics: vi.fn(), platformGeography: vi.fn() }))

// The statistics routes only exist in the live portal.
beforeAll(() => { vi.stubEnv('VITE_DEMO_MODE', 'false') })
afterAll(() => { vi.unstubAllEnvs() })

const sample: ExpertStatistics = {
  as_of: '2026-12-28T08:30:00Z', start_date: null, end_date: null,
  experts: 10, tasks: 16, minimum: 3, suppressed: false,
  titles: [{ label: '教授', count: 7 }, { label: '小样本合并', count: 3 }],
  supervisors: [{ label: '仅硕导', count: 10 }],
  institutions: [{ label: '普通本科', count: 6 }, { label: '未匹配', count: 4 }],
}

function statisticsRouter() {
  return createRouter({ history: createMemoryHistory(), routes: appRoutes })
}

async function page(path = '/platform/statistics') {
  const router = statisticsRouter()
  await router.push(path)
  const pinia = createPinia()
  useAuthStore(pinia).$patch({ user: { role: 'platform_reviewer' } })
  const wrapper = mount(ExpertStatisticsPage, { global: {
    plugins: [pinia, router], stubs: { PortalLayout: { template: '<main><slot/></main>' } },
  } })
  await flushPromises()
  return wrapper
}

it('日期链接缺项、重复或无效时不查询全部，恢复有效地址可继续', async () => {
  const api = vi.mocked(platformExpertStatistics).mockClear().mockResolvedValue(sample)
  const wrapper = await page('/platform/statistics?start_date=2026-11-01')
  expect(api).not.toHaveBeenCalled()
  await wrapper.get('[aria-label="送出止日"]').setValue('2026-11-02')
  expect(wrapper.get('[role="status"]').text()).toBe('日期尚未查询')
  await wrapper.vm.$router.push('/platform/statistics')
  await flushPromises()
  expect(wrapper.find('table').exists()).toBe(true)
  for (const date of ['2026-02-30', ['2026-11-01', '2026-11-03']]) {
    await wrapper.vm.$router.push({ query: { start_date: date, end_date: date } })
    await flushPromises()
    expect(wrapper.find('table').exists()).toBe(false)
    expect(wrapper.get('[role="alert"]').text()).toContain('日期')
  }
  expect(api).toHaveBeenCalledTimes(1)
  await wrapper.get('form').trigger('reset')
  await flushPromises()
  expect(wrapper.find('table').exists()).toBe(true)
  expect(api).toHaveBeenCalledTimes(2)
  wrapper.unmount()
})

it('地图加载失败及恢复后，顶部与页内返回均保留已查询的单日', async () => {
  const router = statisticsRouter()
  const range = '?start_date=2026-12-27&end_date=2026-12-27'
  await router.push('/platform/statistics/map' + range)
  const pinia = createPinia()
  useAuthStore(pinia).$patch({ user: { role: 'platform_reviewer' } })
  const empty = { total: 0, unmatched: 0, withheld: 0, regions: [] }
  vi.mocked(platformGeography).mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({
    as_of: sample.as_of, start_date: '2026-12-27', end_date: '2026-12-27', minimum: 3,
    sending: empty, receiving: empty,
  })
  const wrapper = mount(GeographyPage, { global: { plugins: [pinia, router] } })
  await flushPromises()
  const path = '/platform/statistics' + range
  expect(wrapper.get('nav [aria-current="page"]').attributes('href')).toBe(path)
  await wrapper.get('[role="alert"] button').trigger('click')
  await flushPromises()
  expect(wrapper.get('.actions a').attributes('href')).toBe(path)
  wrapper.unmount()
})

it('只定位有参考点的高校，复位和切换送接对象不会残留原单位', async () => {
  const router = statisticsRouter()
  await router.push('/platform/statistics/map')
  const pinia = createPinia()
  useAuthStore(pinia).$patch({ user: { role: 'platform_reviewer' } })
  const region = { province: '福建省', count: 8, unit_count: 2 }
  const totals = { total: 8, unmatched: 0, withheld: 0 }
  vi.mocked(platformGeography).mockResolvedValueOnce({
    as_of: sample.as_of, start_date: null, end_date: null, minimum: 3,
    receiving: { ...totals, regions: [{ ...region, units: [] }] },
    sending: { ...totals, regions: [{ ...region, units: [
      { name: '福州大学', count: 6, point: { longitude: 119.193694, latitude: 26.059694 } },
      { name: '示例高校', count: 2 },
    ] }] },
  })
  const wrapper = mount(GeographyPage, { global: { plugins: [pinia, router] } })
  await flushPromises()
  expect(wrapper.text()).not.toContain('福州大学')
  await wrapper.get('.switch button:last-child').trigger('click')
  const plot = wrapper.get('svg.plot')
  expect(wrapper.get('.detail').text()).toContain('仅省级')
  expect(wrapper.findAll('.detail button')).toHaveLength(1)
  await wrapper.get('.detail button').trigger('click')
  expect(wrapper.get('.readout').text()).toContain('福州大学')
  const [left, top, width, height] = plot.attributes('viewBox')!.split(' ').map(Number) as [number, number, number, number]
  expect(width).toBeLessThan(1080)
  expect(left + width / 2).toBeCloseTo(844, -1)
  expect(top + height / 2).toBeCloseTo(635, -1)
  await wrapper.get('[aria-label="复位地图"]').trigger('click')
  expect(plot.attributes('viewBox')).toBe('0 0 1080 844')
  expect(wrapper.get('.readout').text()).not.toContain('福州大学')
  await wrapper.get('.detail button').trigger('click')
  await wrapper.get('.switch button:first-child').trigger('click')
  expect(wrapper.html()).not.toContain('福州大学')
  expect(wrapper.text()).toContain('仅显示地区汇总')
  wrapper.unmount()
})

it('同一页面的路由日期变化同步查询与地图链接，表单回写不重复请求', async () => {
  const api = vi.mocked(platformExpertStatistics).mockClear().mockResolvedValue(sample)
  const wrapper = await page()
  const period = { start_date: '2026-10-01', end_date: '2026-10-31' }
  await wrapper.vm.$router.push({ query: period })
  await flushPromises()
  expect(api).toHaveBeenLastCalledWith(period, expect.any(AbortSignal))
  expect(wrapper.get('a').attributes('href')).toBe('/platform/statistics/map?start_date=2026-10-01&end_date=2026-10-31')
  await wrapper.get('form').trigger('reset')
  await flushPromises()
  expect(wrapper.vm.$route.query).toEqual({})
  expect(api).toHaveBeenCalledTimes(3)
  wrapper.unmount()
})

it('三类分布都以专家人数为分母，较早的查询不能覆盖小样本或空结果', async () => {
  let late!: (value: ExpertStatistics) => void
  const api = vi.mocked(platformExpertStatistics).mockResolvedValueOnce(sample)
    .mockImplementationOnce(() => new Promise(resolve => { late = resolve }))
    .mockResolvedValueOnce({ ...sample, experts: 2, tasks: 3, suppressed: true })
    .mockResolvedValueOnce({ ...sample, experts: 0, tasks: 0, suppressed: true })
  const wrapper = await page()
  expect(wrapper.findAll('table')).toHaveLength(3)
  expect(wrapper.get('table').text()).toContain('70%')
  expect(wrapper.text()).toContain('仅硕导')
  expect(wrapper.text()).toContain('未匹配')
  await wrapper.get('form').trigger('submit')
  expect(wrapper.find('table').exists()).toBe(false)
  await wrapper.get('form').trigger('reset')
  late(sample)
  await flushPromises()
  expect(api.mock.calls[1]?.[1]?.aborted).toBe(true)
  expect(wrapper.text()).toContain('不足 3 名')
  expect(wrapper.text()).not.toContain('教授')
  await wrapper.get('form').trigger('reset')
  await flushPromises()
  expect(wrapper.text()).toContain('暂无接评专家')
  wrapper.unmount()
})

it('按已提交的日期重试查询，失败时不残留旧数据', async () => {
  const period = { start_date: '2026-11-01', end_date: '2026-11-30' }
  const api = vi.mocked(platformExpertStatistics).mockResolvedValueOnce(sample)
    .mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({ ...sample, ...period })
  const wrapper = await page()
  await wrapper.get('[aria-label="送出起日"]').setValue(period.start_date)
  await wrapper.get('[aria-label="送出止日"]').setValue(period.end_date)
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(wrapper.find('table').exists()).toBe(false)
  await wrapper.get('[role="alert"] button').trigger('click')
  await flushPromises()
  expect(api.mock.lastCall?.[0]).toEqual(period)
  expect(wrapper.findAll('table')).toHaveLength(3)
  wrapper.unmount()
})
