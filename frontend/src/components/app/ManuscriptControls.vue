<script setup lang="ts">
import { nextTick } from 'vue'
import { ArrowLeft, ArrowRight, Minus, Plus, ZoomIn } from '@element-plus/icons-vue'

// 命中处的核对倍率。整页或适宽显示已更大时不缩小。
const HIT_ZOOM = 150
const props = defineProps<{ count: number; scale: number; offset?: boolean; hit?: boolean }>()
const emit = defineEmits<{ 'focus-hit': [] }>()
const page = defineModel<number>('page', { required: true })
const zoom = defineModel<number>('zoom', { required: true })
const fitWidth = defineModel<boolean>('fitWidth', { required: true })

function go(n: number) {
  if (!Number.isInteger(n) || n < 1 || n > props.count) return false
  page.value = n
  return true
}
function turnByKey(e: KeyboardEvent) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
  const el = e.target as HTMLElement
  if (!el.matches('.surface') || el.scrollWidth > el.clientWidth) return
  e.preventDefault()
  go(page.value + (e.key === 'ArrowLeft' ? -1 : 1))
}
function enter(e: Event) {
  const el = e.target as HTMLInputElement
  if (!go(el.valueAsNumber)) el.value = String(page.value)
}
function fit(width: boolean) {
  zoom.value = 0
  fitWidth.value = width
}
async function magnifyHit() {
  zoom.value = Math.max(HIT_ZOOM, props.scale)
  // 等阅读区按新倍率开始重绘，再把视野移回命中处。
  await nextTick()
  emit('focus-hit')
}
defineExpose({ turnByKey })
</script>
<template>
  <div class="paging">
    <span v-if="offset">匿名稿</span>
    <button type="button"
      aria-label="上一页"
      title="上一页（正文聚焦时按 ←）"
      :disabled="page <= 1"
      @click="go(page - 1)"
    >
      <ArrowLeft />
    </button>
    <input
      type="number"
      min="1"
      :disabled="!count"
      :max="count"
      :value="page"
      aria-label="PDF 物理页码"
      @change="enter"
      @keydown.enter.prevent="enter"
    />
    / {{ count || '–' }}
    <button type="button"
      aria-label="下一页"
      title="下一页（正文聚焦时按 →）"
      :disabled="page >= count"
      @click="go(page + 1)"
    >
      <ArrowRight />
    </button>
  </div>
  <div class="zoom">
    <button type="button" aria-label="缩小" :disabled="scale <= 25" @click="zoom = Math.max(25, scale - 25)">
      <Minus />
    </button>
    <span>{{ scale ? scale + '%' : '–' }}</span>
    <button type="button"
      aria-label="放大"
      :disabled="!scale || scale >= 250"
      @click="zoom = Math.min(250, scale + 25)"
    >
      <Plus />
    </button>
    <button type="button" title="恢复整页显示" :aria-pressed="!zoom && !fitWidth" @click="fit(false)">
      整页
    </button>
    <button type="button" title="适应栏宽" :aria-pressed="!zoom && fitWidth" @click="fit(true)">适宽</button>
  </div>
  <button v-if="hit" type="button" class="hit" data-zoom-hit title="放大并移到检测词，点整页或适宽返回总览"
    @click="magnifyHit">
    <ZoomIn aria-hidden="true" />放大命中处
  </button>
</template>
<style scoped>
.paging, .zoom, button {
  display: flex;
  align-items: center;
  gap: .25rem;
  white-space: nowrap;
}
.paging { font-variant-numeric: tabular-nums; }
svg { width: 1rem; height: 1rem; }
button {
  justify-content: center;
  min-height: 2rem;
  padding: 0 .5rem;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  color: var(--color-text-body);
  cursor: pointer;
  transition: color var(--duration-fast), background-color var(--duration-fast), border-color var(--duration-fast);
}
button:hover:not(:disabled) {
  color: var(--color-primary);
  background: var(--color-surface-selected);
}
button:disabled {
  color: var(--color-text-disabled);
  cursor: default;
}
.zoom span {
  min-width: 2.75rem;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.zoom button[aria-pressed='true'] {
  color: var(--color-primary);
  background: var(--color-surface-selected);
  font-weight: 550;
}
.hit {
  gap: .35rem;
  color: var(--color-primary);
  background: var(--color-bg);
  border-color: var(--color-primary-border);
  font-weight: 550;
}
.paging input {
  width: 3.2rem;
  height: 2rem;
  text-align: center;
  color: var(--color-text-primary);
  background: var(--color-bg);
  appearance: textfield;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
}
.paging input:hover:enabled { border-color: var(--color-border-hover); }
.paging input:focus-visible { border-color: var(--color-focus); outline-offset: 0; }
.paging input::-webkit-inner-spin-button {
  appearance: none;
}
@media (max-width: 1100px) {
  button { padding-inline: .35rem; }
  .zoom, .paging { gap: .15rem; }
  .hit svg { display: none; }
}
@media (max-width: 760px) {
  button { min-height: 2.5rem; }
  .paging {
    grid-row: 2;
  }
  .paging input { height: 2.25rem; }
  .zoom {
    grid-area: 2 / 2 / 3 / 4;
    justify-self: end;
  }
  .hit { grid-column: 1 / -1; }
  .hit svg { display: block; }
}
@media (max-width: 420px) {
  .paging span { display: none; }
}
@media (max-width: 365px) {
  .zoom span { display: none; }
  button { padding-inline: .25rem; }
}
</style>
