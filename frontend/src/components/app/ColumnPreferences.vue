<script setup lang="ts">
import { Rank } from '@element-plus/icons-vue'
import { computed, nextTick, ref, useId, watch } from 'vue'
import type { useColumnPreferences } from '@/composables/useColumnPreferences'

const props = defineProps<{ preferences: ReturnType<typeof useColumnPreferences>; label: string }>()
const movable = computed(() => props.preferences.orderedColumns.value.filter(c => c.id !== 'actions').length)
const hasActions = computed(() => movable.value < props.preferences.orderedColumns.value.length)
const open = ref(false), trigger = ref<HTMLButtonElement>(), panel = ref<HTMLElement>()
const panelId = useId()
const above = ref(false)
const availableHeight = ref(0)
watch(open, (visible, _, cleanup) => {
  if (!visible || !trigger.value) return
  const root = trigger.value.parentElement
  const { top, bottom } = trigger.value.getBoundingClientRect()
  above.value = top > window.innerHeight - bottom
  availableHeight.value = Math.max(top, window.innerHeight - bottom)
  function dismissOutside(event: Event) {
    if (event.target instanceof Node && !root?.contains(event.target)) open.value = false
  }
  document.addEventListener('pointerdown', dismissOutside, true)
  document.addEventListener('focusin', dismissOutside, true)
  cleanup(() => {
    document.removeEventListener('pointerdown', dismissOutside, true)
    document.removeEventListener('focusin', dismissOutside, true)
  })
})
let dragged: string | null = null
async function move(id: string, index: number) {
  props.preferences.move(id, index)
  await nextTick()
  Array.from(panel.value?.querySelectorAll<HTMLElement>('[data-column-option]') ?? [])
    .find(el => el.dataset.columnOption === id)?.focus()
}
function startDrag(event: DragEvent, id: string) {
  dragged = id
  event.dataTransfer?.setData('text/plain', id)
}
function drop(index: number) {
  if (dragged) void move(dragged, index)
  dragged = null
}
async function close() {
  open.value = false
  await nextTick()
  trigger.value?.focus()
}
</script>

<template>
  <div class="column-preferences" @keydown.esc="open && close()">
    <button ref="trigger" type="button" data-column-settings :aria-expanded="open" :aria-controls="panelId" @click="open = !open">设置显示列</button>
    <Transition name="column-panel">
      <section v-if="open" :id="panelId" ref="panel" class="column-panel" :class="{ above }"
        :style="{ '--available': availableHeight + 'px' }" data-column-panel :aria-label="`${label}列设置`" @keydown.esc.stop="close">
        <header><strong>{{ label }}列设置</strong><button type="button" @click="close">关闭</button></header>
        <p>拖动或用上下键调整顺序。必选列始终显示{{ hasActions ? '，操作列固定在最后' : '' }}。</p>
        <TransitionGroup name="column-option" tag="ul">
          <li v-for="(column, index) in preferences.orderedColumns.value" :key="column.id" :data-column-option="column.id" tabindex="0"
            @dragover.prevent @drop.prevent="drop(index)"
            @keydown.up.prevent="move(column.id, index - 1)" @keydown.down.prevent="move(column.id, index + 1)">
            <span v-if="column.id === 'actions'" class="drag-spacer" aria-hidden="true" />
            <span v-else draggable="true" :data-column-drag="column.id" class="drag-handle" aria-hidden="true" @dragstart="startDrag($event, column.id)" @dragend="dragged = null"><Rank /></span>
            <label><input type="checkbox" :data-column-toggle="column.id" :checked="preferences.visibleColumns.value.some(c => c.id === column.id)" :disabled="column.required || column.id === 'actions'" @change="preferences.setVisible(column.id, ($event.target as HTMLInputElement).checked)">{{ column.label }}</label>
            <button type="button" :disabled="index === 0 || column.id === 'actions'" :aria-label="`上移${column.label}`" @click="move(column.id, index - 1)">上移</button>
            <button type="button" :disabled="column.id === 'actions' || index >= movable - 1" :aria-label="`下移${column.label}`" @click="move(column.id, index + 1)">下移</button>
          </li>
        </TransitionGroup>
        <p v-if="preferences.storageError.value" role="status">浏览器未能保存设置 当前选择仅在本次页面有效</p>
        <button type="button" data-reset-columns @click="preferences.reset">恢复默认列</button>
      </section>
    </Transition>
  </div>
</template>

<style scoped>
.column-preferences { position:relative; margin-left:auto; font-size:.8125rem; }
button {
  padding:.3rem .625rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm);
  background:var(--color-bg); color:var(--color-primary); cursor:pointer;
  transition:border-color var(--duration-fast),background-color var(--duration-fast);
}
button:hover:not(:disabled) { border-color:var(--color-border-hover); background:var(--color-primary-50); }
button:active:not(:disabled) { background:var(--color-primary-soft); }
button:disabled { color:var(--color-text-disabled); cursor:default; }
.column-panel {
  position:absolute; z-index:4; top:calc(100% + .5rem); right:0;
  width:min(26rem,calc(100vw - 2.5rem)); max-height:min(65dvh,calc(var(--available) - 1.5rem)); overflow:auto;
  padding:.875rem 1rem 1rem; border:1px solid var(--color-border); border-radius:var(--radius-md);
  background:var(--color-bg); color:var(--color-text-body); box-shadow:var(--shadow-md);
}
.column-panel.above { top:auto; bottom:calc(100% + .5rem); }
header, li { display:flex; align-items:center; gap:.5rem; }
header { justify-content:space-between; }
header strong { color:var(--color-text-strong); font-size:.9375rem; font-weight:600; }
p { margin:.375rem 0 .625rem; color:var(--color-text-secondary); line-height:1.6; }
ul { margin:0 0 .875rem; padding:0; border-top:1px solid var(--color-border); list-style:none; }
li { min-height:2.75rem; border-bottom:1px solid var(--color-border-subtle); border-radius:var(--radius-xs); transition:background-color var(--duration-fast); }
li:hover { background:var(--color-surface-hover); }
li:focus { outline:2px solid var(--color-focus); outline-offset:-2px; }
label { display:flex; flex:1; align-items:center; gap:.5rem; min-width:0; color:var(--color-text-primary); }
input { accent-color:var(--color-primary); }
.drag-handle, .drag-spacer { flex:none; width:1.75rem; }
.drag-handle { display:grid; place-items:center; height:1.75rem; color:var(--color-text-tertiary); cursor:grab; }
.drag-handle:active { cursor:grabbing; }
.drag-handle svg { width:1rem; height:1rem; }
.column-panel-enter-active, .column-panel-leave-active, .column-option-move { transition:opacity var(--duration-base) var(--ease-standard),transform var(--duration-base) var(--ease-standard); }
.column-panel-enter-from, .column-panel-leave-to { opacity:0; transform:translateY(-.375rem); }
@media (prefers-reduced-motion:reduce) { .column-panel-enter-active, .column-panel-leave-active, .column-option-move { transition:none; } }
</style>
