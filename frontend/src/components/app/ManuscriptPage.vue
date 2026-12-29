<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  PDFPageProxy,
  RenderTask,
  TextLayer,
} from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { getFileContent } from '@/api/files'
import { isAccessDenied } from '@/api/errors'

const props = defineProps<{
  // Students and schools load by authorized file ID. Experts already hold an authorized anonymous PDF.
  source: string | Blob
  hideHeading?: boolean
  page: number
  zoom: number
  fitWidth?: boolean
  term: string
  label: string
  description?: string
}>()
const emit = defineEmits<{
  denied: []
  loaded: [pages: number]
  rendered: [page: number]
  fit: [percent: number]
  scroll: [x: number, y: number]
}>()
const paper = shallowRef<PDFDocumentProxy>()
const missing = computed(() => !!paper.value && (props.page < 1 || props.page > paper.value.numPages))
const surface = ref<HTMLElement>(),
  sheet = ref<HTMLElement>()
const error = ref(''),
  loading = ref(true),
  textWarning = ref('')
const width = ref(0),
  height = ref(0)
const base = new URL(
  import.meta.env.DEV ? '/node_modules/pdfjs-dist/' : import.meta.env.BASE_URL + 'pdf-reader/',
  location.origin,
).href
let task: PDFDocumentLoadingTask | undefined
let observer: ResizeObserver | undefined
const transfer = new AbortController()
const cssUnits = 96 / 72
let generation = 0

// The parent keys each pane by its authorized file. Never reuse a canvas across versions.
async function load() {
  const own = ++generation
  error.value = ''
  textWarning.value = ''
  paper.value = undefined
  loading.value = true
  emit('loaded', 0)
  try {
    await task?.destroy()
    if (own !== generation) return
    const [pdf, blob] = await Promise.all([
      import('pdfjs-dist'),
      typeof props.source === 'string' ? getFileContent(props.source, transfer.signal) : props.source,
    ])
    if (own !== generation) return
    const data = await blob.arrayBuffer()
    if (own !== generation) return
    pdf.GlobalWorkerOptions.workerSrc = worker
    task = pdf.getDocument({
      data,
      cMapUrl: base + 'cmaps/',
      standardFontDataUrl: base + 'standard_fonts/',
      wasmUrl: base + 'wasm/',
      iccUrl: base + 'iccs/',
    })
    const doc = await task.promise
    if (own !== generation) return
    paper.value = doc
    emit('loaded', doc.numPages)
  } catch (e) {
    if (own !== generation) return
    if (isAccessDenied(e)) emit('denied')
    loading.value = false
    error.value = e instanceof Error ? e.message : '材料加载失败'
  }
}

// 同一页切换栏宽或缩放时，保持视野中心在纸面上的相对位置。
let center: { x: number; y: number } | undefined
let renderedWords: HTMLElement | undefined
// PDF.js can split a word across multiple positioned spans or insert layout spaces.
// Find literal ranges in reading order, then mark each fragment in its own span.
function markMatches(layer: HTMLElement, term: string) {
  for (const mark of layer.querySelectorAll('mark')) mark.replaceWith(mark.textContent ?? '')
  const chars = Array.from(term.replace(/[\s\p{Cf}\p{Variation_Selector}]/gu, ''))
  if (!chars.length) return
  // The PDF viewer may normalize the full-width stars used for Chinese replacements.
  const rawText = layer.textContent ?? ''
  const text = /^\*+$/.test(term) ? rawText.replaceAll('＊', '*') : rawText
  const pattern = chars.map(c => c.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')).join('[\\s\\p{Cf}\\p{Variation_Selector}]*')
  const matches = text.matchAll(new RegExp(pattern, 'gu'))
  let match = matches.next().value
  let first: HTMLElement | undefined
  let offset = 0
  for (const span of layer.querySelectorAll('span:not(.markedContent)')) {
    if (!match) break
    const raw = span.textContent ?? ''
    if (!raw) continue
    const end = offset + raw.length
    let cursor = 0
    while (match && match.index < end) {
      const start = Math.max(0, match.index - offset)
      const stop = match.index + match[0].length
      if (!cursor) span.textContent = ''
      const until = Math.min(stop, end) - offset
      const mark = document.createElement('mark')
      mark.textContent = raw.slice(start, until)
      span.append(raw.slice(cursor, start), mark)
      first ??= mark
      cursor = until
      if (stop > end) break
      match = matches.next().value
    }
    if (cursor) span.append(raw.slice(cursor))
    offset = end
  }
  return first
}
function highlight(move = true) {
  if (move && props.term) center = undefined
  if (!renderedWords) return
  const hasText = renderedWords.textContent?.trim()
  const first = markMatches(renderedWords, props.term)
  textWarning.value = !hasText
    ? '没有可提取的文字，请人工核查'
    : props.term && !first
      ? '未能定位检测词，请人工核查'
      : ''
  const box = surface.value
  if (move && first && box) {
    const mark = first.getBoundingClientRect(),
      rect = box.getBoundingClientRect()
    box.scrollTop += mark.top - rect.top - rect.height / 3
    // 横向居中整处命中，比栏宽更长时从词首显示。
    box.scrollLeft += mark.left - rect.left - Math.max(0, (rect.width - mark.width) / 2)
  }
}
watch(() => props.term, () => highlight(), { flush: 'post' })

watch(() => props.page, () => {
  textWarning.value = ''
  center = undefined
})
watch(
  [paper, width, height, () => props.page, () => props.zoom, () => props.fitWidth],
  async ([doc, w, h, page, zoom, fitWidth], _, cleanup) => {
    renderedWords = undefined
    if (!doc || !sheet.value) return
    sheet.value.replaceChildren()
    error.value = ''
    loading.value = !missing.value
    if (!loading.value || !w || !h) return
    let stale = false,
      source: PDFPageProxy | undefined,
      rendering: RenderTask | undefined,
      text: TextLayer | undefined
    cleanup(() => {
      stale = true
      rendering?.cancel()
      text?.cancel()
    })
    try {
      const pdf = await import('pdfjs-dist')
      if (stale) return
      source = await doc.getPage(page)
      if (stale) return
      const initial = source.getViewport({ scale: 1 })
      const fit = fitWidth ? w / initial.width : Math.min(w / initial.width, h / initial.height)
      emit('fit', Math.round((100 * fit) / cssUnits))
      const scale = zoom ? (zoom / 100) * cssUnits : fit
      const viewport = source.getViewport({ scale })
      const canvas = document.createElement('canvas')
      const words = document.createElement('div')
      words.className = 'words'
      const ratio = Math.min(
        Math.max(1.5, devicePixelRatio),
        Math.sqrt(12_000_000 / (viewport.width * viewport.height)),
      )
      canvas.width = Math.ceil(viewport.width * ratio)
      canvas.height = Math.ceil(viewport.height * ratio)
      canvas.style.width = viewport.width + 'px'
      canvas.style.height = viewport.height + 'px'
      canvas.setAttribute('aria-label', props.label + '第 ' + page + ' 页')
      sheet.value.style.setProperty('--total-scale-factor', String(scale * viewport.userUnit))
      sheet.value.replaceChildren(canvas, words)
      rendering = source.render({ canvas, viewport, transform: [ratio, 0, 0, ratio, 0, 0] })
      await rendering.promise
      if (stale) return
      loading.value = false
      await nextTick()
      if (stale) return
      emit('rendered', page)
      restorePosition()
      try {
        text = new pdf.TextLayer({
          textContentSource: source.streamTextContent(),
          container: words,
          viewport,
        })
        await text.render()
        if (stale) return
        renderedWords = words
        highlight(!center)
      } catch {
        if (!stale) textWarning.value = '此页文字无法提取，请对照原文核查'
      }
    } catch (e) {
      if (!stale) {
        loading.value = false
        error.value = e instanceof Error ? e.message : '此页无法显示'
      }
    } finally {
      source?.cleanup()
    }
  },
  { flush: 'post' },
)

let restored: { left: number; top: number } | undefined
function restorePosition() {
  const el = surface.value
  if (!el?.clientWidth || !el.clientHeight || loading.value || error.value || missing.value) return
  el.scrollLeft = center ? center.x * el.scrollWidth - el.clientWidth / 2 : 0
  el.scrollTop = center ? center.y * el.scrollHeight - el.clientHeight / 2 : 0
  // 程序设置的滚动不回传，避免重绘或到达滚动边界时把另一栏拉回。
  restored = { left: el.scrollLeft, top: el.scrollTop }
}
function sync(x: number, y: number) {
  center = { x, y }
  restorePosition()
}
function sharePosition() {
  if (center) emit('scroll', center.x, center.y)
}
function onScroll() {
  const el = surface.value!
  if (!el.clientWidth || loading.value || error.value || missing.value) return
  if (el.scrollLeft === restored?.left && el.scrollTop === restored.top) return
  restored = undefined
  center = {
    x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
    y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
  }
  sharePosition()
}
defineExpose({ sync, highlight, sharePosition })
onMounted(async () => {
  void load()
  await nextTick()
  if (!surface.value || typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(([size]) => {
    if (!size) return
    // 显示大图时滚动条会改变内容区大小，整页缩放以稳定的外框为准。
    const box = size.borderBoxSize?.[0]
    width.value = Math.max(0, Math.floor(surface.value?.clientWidth || size.contentRect.width) - 6)
    height.value = Math.max(0, Math.floor(box?.blockSize ?? size.contentRect.height) - 6)
  })
  observer.observe(surface.value, {box:'border-box'})
})
onBeforeUnmount(() => {
  generation++
  transfer.abort()
  observer?.disconnect()
  void task?.destroy()
})
</script>
<template>
  <h3 v-if="!hideHeading">
    <span class="name"><slot />{{ label }}</span>
    <small v-if="textWarning" role="status">{{ textWarning }}</small>
    <small v-else>{{ description }}</small>
    <span v-if="paper" class="page-info">
      <slot name="page-info">
        <template v-if="!missing">第 {{ page }} / {{ paper.numPages }} 页</template>
      </slot>
    </span>
  </h3>
  <div ref="surface" class="surface" :aria-label="label" tabindex="0" @scroll="onScroll">
    <div v-if="error" role="alert">
      {{ hideHeading ? '暂时无法显示此页，请重试或在新窗口阅读。' : error }}
      <button type="button" @click="load">重新加载{{ label }}</button>
    </div>
    <div v-else-if="loading" role="status">正在加载{{ label }}…</div>
    <div v-else-if="paper && missing" role="status">
      {{ label }}共 {{ paper.numPages }} 页，无对应页
    </div>
    <div
      ref="sheet"
      v-show="!loading && !error && paper && !missing"
      class="sheet"
    ></div>
  </div>
</template>
<style scoped>
h3 {
  container-type:inline-size;
  display:flex;
  flex-wrap:wrap;
  align-items:center;
  gap:0 .4rem;
  min-height:2.85rem;
  padding:0 .3rem;
  color:var(--color-text-strong);
  font-size:.9375rem;
  font-weight:600;
}
.name {display:flex;flex:none;align-items:center;gap:.4rem;white-space:nowrap}
h3 small,.page-info {color:var(--color-text-secondary);font-weight:400;font-size:.8125rem}
/* 说明的是稿件给谁看，属于身份隔离边界 */
h3 small:not([role]):not(:empty) {padding:.05rem .4rem;border-radius:var(--radius-xs);color:var(--color-blind-rail);background:var(--color-blind-rail-soft);font-size:.75rem;line-height:1.25rem}
.page-info {margin-left:auto;white-space:nowrap;font-variant-numeric:tabular-nums}
h3 small[role=status] {flex:1 0 0;min-width:0;color:var(--color-warning);font-size:.75rem;text-wrap:balance}
@container (max-width: 22rem) {
  .name {font-size:.8rem}
  h3 small:not([role]),.name :slotted(svg) {display:none}
}
@container (max-width: 24rem) {
  h3 small[role=status] {order:1;flex-basis:100%}
}
.surface {
  height: 100%;
  overflow: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  overscroll-behavior: contain;
  padding: 3px;
}
.surface [role] {
  padding: 1rem;
  font-size: 0.875rem;
  color: var(--color-text-secondary);
  text-align: center;
  overflow-wrap: anywhere;
}
.surface button:hover { border-color: var(--color-border-hover); }
.surface [role='alert'] { color: var(--color-danger); }
.surface button {
  display: block;
  margin: 0.8rem auto;
  min-height: 2.25rem;
  padding: 0 0.875rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-primary);
  cursor: pointer;
}
.sheet {
  position: relative;
  width: max-content;
  margin: auto;
  background: var(--color-bg);
  box-shadow: 0 0 0 1px var(--color-border-strong);
}
.sheet :deep(canvas) {
  display: block;
  max-width: none;
}
.sheet :deep(.words) {
  position: absolute;
  inset: 0;
  overflow: clip;
  line-height: 1;
  text-align: initial;
  transform-origin: 0 0;
  /* 标记叠在正文上，相乘后字迹保持原色 */
  mix-blend-mode: multiply;
  --min-font-size: 1;
  --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size));
}
.sheet :deep(.words span) {
  position: absolute;
  white-space: pre;
  color: transparent;
  transform-origin: 0 0;
  font-size: calc(var(--text-scale-factor) * var(--font-height));
  transform: rotate(var(--rotate, 0deg)) scaleX(var(--scale-x, 1))
    scale(calc(1 / var(--min-font-size)));
}
.sheet :deep(mark) {
  color: transparent;
  background: var(--color-status-warning-border);
}
.sheet :deep(.words ::selection) {
  background: var(--color-primary-border);
}
</style>
