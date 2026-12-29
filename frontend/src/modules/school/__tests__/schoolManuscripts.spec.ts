import { afterEach, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import Reader from '../components/SchoolManuscripts.vue'
import Pane from '@/components/app/ManuscriptPage.vue'

enableAutoUnmount(afterEach)
async function open() {
  const files = ['original', 'anonymous'].map((purpose) => ({
    file_id: purpose,
    purpose,
    filename: purpose + '.pdf',
  }))
  const wrapper = mount(Reader, {
    props: { files },
    global: {
      stubs: {
        ManuscriptPage: {
          template: '<div class="surface" tabindex="0"><slot name="page-info" /></div>',
          methods: { highlight() {}, sync() {}, sharePosition() {} },
        },
      },
    },
  })
  const [left, right] = wrapper.findAllComponents(Pane)
  left!.vm.$emit('loaded', 119)
  right!.vm.$emit('loaded', 120)
  await nextTick()
  return wrapper
}

it('uses the measured fit rather than a fixed starting zoom and can restore fit', async () => {
  const w = await open()
  const [left, right] = w.findAllComponents(Pane)
  left!.vm.$emit('fit', 40)
  right!.vm.$emit('fit', 40)
  await nextTick()
  await w.get('[aria-label="缩小"]').trigger('click')
  expect(Number(right!.attributes('zoom'))).toBeLessThan(40)
  expect(Number(right!.attributes('zoom'))).toBeGreaterThan(0)
  await w.get('[title="恢复整页显示"]').trigger('click')
  expect(left!.attributes('zoom')).toBe('0')
})
it('keeps physical pages aligned, limits single-file paging and highlights only the targeted anonymous page', async () => {
  const w = await open()
  w.vm.locate(120, '待核对')
  await nextTick()
  const [left, right] = w.findAllComponents(Pane)
  expect(left!.attributes('page')).toBe('120')
  expect(left!.attributes('term')).toBe('')
  expect(right!.attributes('term')).toBe('待核对')
  await w
    .findAll('button')
    .find((b) => b.text() === '原稿')!
    .trigger('click')
  const input = w.get('input[type="number"]')
  expect(input.element.value).toBe('119')
  await input.setValue('121')
  expect(input.element.value).toBe('119')
  expect(right!.attributes('term')).toBe('')
  w.vm.locate(12, '另一处')
  await nextTick()
  expect(
    w
      .findAll('button')
      .find((b) => b.text() === '匿名稿')!
      .attributes('aria-pressed'),
  ).toBe('true')
  expect(right!.attributes('page')).toBe('12')
})

it('aligns the original independently while findings and keyboard navigation follow the anonymous PDF', async () => {
  const w = await open()
  const [left, right] = w.findAllComponents(Pane)
  const original = w.get('[aria-label="原稿对照页码"]')
  await original.setValue('2')
  w.vm.locate(38, '学校')
  await nextTick()
  expect(left!.attributes('page')).toBe('39')
  expect(right!.attributes('page')).toBe('38')
  expect(right!.attributes('term')).toBe('学校')
  await original.setValue('120')
  expect(original.element.value).toBe('39')
  await w.get('.surface').trigger('keydown', { key: 'ArrowRight' })
  expect(left!.attributes('page')).toBe('40')
  expect(right!.attributes('term')).toBe('')
  await w.findAll('button').find((b) => b.text() === '原稿')!.trigger('click')
  expect(w.get('input[type="number"]').element.value).toBe('40')
  await w.findAll('button').find((b) => b.text() === '双稿对照')!.trigger('click')
  expect(right!.attributes('page')).toBe('39')
  await w.findAll('button').find((b) => b.text() === '恢复同页')!.trigger('click')
  expect(left!.attributes('page')).toBe('39')
})

const button = (w: Awaited<ReturnType<typeof open>>, text: string) =>
  w.findAll('button').find((b) => b.text() === text)!

it('offers the hit zoom only for a located hit and returns to either overview without leaving the page', async () => {
  const w = await open()
  const [left, right] = w.findAllComponents(Pane)
  left!.vm.$emit('fit', 54)
  right!.vm.$emit('fit', 54)
  await nextTick()
  expect(w.find('[data-zoom-hit]').exists()).toBe(false)
  w.vm.locate(12, '待核对')
  await nextTick()
  expect(right!.attributes('zoom')).toBe('0')
  await w.get('[data-zoom-hit]').trigger('click')
  expect([left!, right!].map((p) => [p.attributes('page'), p.attributes('zoom')])).toEqual([
    ['12', '150'],
    ['12', '150'],
  ])
  // Moving on to the next hit keeps the reading size.
  w.vm.locate(13, '另一处')
  await nextTick()
  expect(right!.attributes()).toMatchObject({ page: '13', zoom: '150', term: '另一处' })
  await button(w, '适宽').trigger('click')
  expect(right!.attributes()).toMatchObject({ page: '13', zoom: '0', 'fit-width': 'true' })
  await w.get('[data-zoom-hit]').trigger('click')
  await button(w, '整页').trigger('click')
  expect(right!.attributes()).toMatchObject({ page: '13', zoom: '0', 'fit-width': 'false' })
  await w.get('[aria-label="下一页"]').trigger('click')
  expect(w.find('[data-zoom-hit]').exists()).toBe(false)
})

it('never shrinks a page that is already larger than the hit zoom', async () => {
  const w = await open()
  const right = w.findAllComponents(Pane)[1]!
  right.vm.$emit('fit', 190)
  w.vm.locate(3, '待核对')
  await nextTick()
  await w.get('[data-zoom-hit]').trigger('click')
  expect(right.attributes('zoom')).toBe('190')
})

it('keeps page, offset and zoom while switching between the original, anonymous and paired views', async () => {
  const w = await open()
  const [left, right] = w.findAllComponents(Pane)
  await w.get('[aria-label="原稿对照页码"]').setValue('4')
  w.vm.locate(38, '学校')
  await nextTick()
  await w.get('[data-zoom-hit]').trigger('click')
  for (const [mode, shown] of [['原稿', '41'], ['匿名稿', '38'], ['原稿', '41'], ['双稿对照', '38']] as const) {
    await button(w, mode).trigger('click')
    expect(w.get<HTMLInputElement>('[aria-label="PDF 物理页码"]').element.value).toBe(shown)
    expect(left!.attributes()).toMatchObject({ page: '41', zoom: '150' })
    expect(right!.attributes()).toMatchObject({ page: '38', zoom: '150', term: '学校' })
  }
})

it('returns to the same anonymous page when the shorter original has no counterpart', async () => {
  const w = await open()
  const right = w.findAllComponents(Pane)[1]!
  w.vm.locate(120, '末页')
  await nextTick()
  await button(w, '原稿').trigger('click')
  const input = w.get<HTMLInputElement>('[aria-label="PDF 物理页码"]')
  expect(input.element.value).toBe('119')
  await button(w, '匿名稿').trigger('click')
  expect(right.attributes()).toMatchObject({ page: '120', term: '末页' })
  // Turning a page in the original is a deliberate move and wins.
  await button(w, '原稿').trigger('click')
  await w.get('[aria-label="上一页"]').trigger('click')
  await button(w, '匿名稿').trigger('click')
  expect(right.attributes('page')).toBe('118')
})

const download = vi.hoisted(() => vi.fn())
vi.mock('@/api/files', () => ({ getFileContent: download }))
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    destroy: vi.fn(),
    promise: Promise.resolve({
      numPages: 2,
      getPage: (page: number) => ({
        getViewport: () => ({ width: 600, height: 800, userUnit: 1 }),
        render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
        streamTextContent: () => page === 1 ? [] : ['某某 ', '学校，与某', '某学 校。'],
        cleanup: vi.fn(),
      }),
    }),
  }),
  TextLayer: class {
    render: () => void
    cancel = vi.fn()
    constructor({ container, textContentSource }: { container: HTMLElement; textContentSource: string[] }) {
      this.render = () => {
        for (const text of textContentSource) {
          const span = document.createElement('span')
          span.textContent = text
          container.append(span)
        }
      }
    }
  },
}))

it('fetches only the anonymous copy on mobile until comparison and aborts both transfers on exit', async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  download.mockImplementation(() => new Promise(() => {}))
  try {
    const files = ['original', 'anonymous'].map((purpose) => ({
      file_id: purpose,
      purpose,
      filename: purpose + '.pdf',
    }))
    const w = mount(Reader, { props: { files } })
    await flushPromises()
    expect(download.mock.calls.map((args) => args[0])).toEqual(['anonymous'])
    await w
      .findAll('button')
      .find((b) => b.text() === '双稿对照')!
      .trigger('click')
    await flushPromises()
    expect(download.mock.calls.map((args) => args[0])).toEqual(['anonymous', 'original'])
    w.unmount()
    expect(download.mock.calls.map((args) => args[1].aborted)).toEqual([true, true])
  } finally {
    vi.unstubAllGlobals()
  }
})

it('keeps scans visible and updates manual review guidance when the page or hit changes', async () => {
  vi.stubGlobal('ResizeObserver', class {
    disconnect = vi.fn()
    observe: () => void
    constructor(resize: (entries: { contentRect: { width: number; height: number } }[]) => void) {
      this.observe = () => resize([{ contentRect: { width: 606, height: 806 } }])
    }
  })
  download.mockResolvedValue({ arrayBuffer: async () => new ArrayBuffer(0) })
  try {
    const pane = mount(Pane, {
      props: { source: 'anonymous', page: 1, zoom: 0, term: '', label: '匿名稿' },
    })
    await vi.waitFor(() => expect(pane.find('canvas').exists()).toBe(true))
    expect(pane.get('canvas').isVisible()).toBe(true)
    expect(pane.get('h3 [role="status"]').text()).toContain('没有可提取的文字')
    expect(pane.get('.surface').text()).not.toContain('没有可提取的文字')
    await pane.setProps({ page: 2 })
    await flushPromises()
    expect(pane.emitted('rendered')).toEqual([[1], [2]])
    expect(pane.find('[role="status"]').exists()).toBe(false)
    await pane.setProps({ term: '未命中的学校' })
    expect(pane.text()).toContain('未能定位')
    await pane.setProps({ term: '某某学校' })
    expect(pane.find('[role="status"]').exists()).toBe(false)
    expect(pane.findAll('mark').map(mark => mark.text()).join('').replace(/\s/g,'')).toBe('某某学校某某学校')
    expect(pane.get('.words').element.textContent).toBe('某某 学校，与某某学 校。')
    await pane.setProps({ term: '学校' })
    expect(pane.find('[role="status"]').exists()).toBe(false)
    expect(pane.get('mark').text()).toBe('学校')
    await pane.setProps({ term: '' })
    expect(pane.find('mark').exists()).toBe(false)
    await pane.setProps({ page: 0 })
    await flushPromises()
    expect(pane.text()).toContain('无对应页')
    expect(pane.find('canvas').exists()).toBe(false)
    expect(pane.emitted('rendered')).toHaveLength(2)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('opens a deferred original at the magnified position already being checked', async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  const synced: number[][] = []
  try {
    const files = ['original', 'anonymous'].map((purpose) => ({ file_id: purpose, purpose, filename: purpose + '.pdf' }))
    const w = mount(Reader, {
      props: { files },
      global: { stubs: { ManuscriptPage: {
        props: ['label'],
        emits: ['scroll', 'loaded', 'fit'],
        template: '<div class="surface" />',
        methods: {
          highlight() {},
          sync(x: number, y: number) { synced.push([x, y]) },
          sharePosition() { if (this.label === '匿名稿') this.$emit('scroll', 0.3, 0.2) },
        },
      } } },
    })
    w.getComponent(Pane).vm.$emit('loaded', 5)
    w.vm.locate(4, '学校')
    await nextTick()
    await w.get('[data-zoom-hit]').trigger('click')
    await w.findAll('button').find((b) => b.text() === '原稿')!.trigger('click')
    await nextTick()
    expect(w.findAllComponents(Pane)[0]!.attributes()).toMatchObject({ page: '4', zoom: '150' })
    expect(synced).toEqual([[0.3, 0.2]])
  } finally {
    vi.unstubAllGlobals()
  }
})
