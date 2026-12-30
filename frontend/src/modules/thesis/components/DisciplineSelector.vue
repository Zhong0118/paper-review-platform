<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useAttrs, useId, watch } from 'vue'

import { ArrowDown } from '@element-plus/icons-vue'
import { searchDisciplines } from '../data/disciplineCatalog'
import type { DisciplineOption } from '../types'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  modelValue?: DisciplineOption
  error?: string
  hint?: string
  /** Kept optional while existing callers migrate from their local demo lists. */
  options?: DisciplineOption[]
}>()

const emit = defineEmits<{ 'update:modelValue': [value: DisciplineOption] }>()
const attrs = useAttrs()
const instanceId = useId()
const controlId = computed(() =>
  typeof attrs.id === 'string' ? attrs.id : `${instanceId}-discipline-control`,
)
const listboxId = `${instanceId}-discipline-listbox`
const root = ref<HTMLElement>()
const control = ref<HTMLButtonElement>()
const searchInput = ref<HTMLInputElement>()
const popover = ref<HTMLElement>()
const query = ref('')
const open = ref(false)
const activeIndex = ref(-1)
const placement = ref<'top' | 'bottom'>('bottom')

const filteredOptions = computed(() => props.options === undefined
  ? searchDisciplines(query.value)
  : props.options.filter(item => `${item.code} ${item.name}`.toLowerCase().includes(query.value.trim().toLowerCase())))
const activeOption = computed(() => filteredOptions.value[activeIndex.value])
const activeDescendant = computed(() =>
  activeOption.value ? optionId(activeOption.value.code) : undefined,
)

watch(query, () => {
  activeIndex.value = -1
})

function optionId(code: string) {
  return `${instanceId}-discipline-${code}`
}

function updatePlacement() {
  if (!control.value || !popover.value) return
  // Mobile keyboards can shrink the visible area without resizing the layout viewport.
  const viewport = window.visualViewport
  popover.value.style.setProperty('--visible-height', `${viewport?.height ?? window.innerHeight}px`)
  popover.value.style.setProperty('--visible-top', `${viewport?.offsetTop ?? 0}px`)
  const rect = control.value.getBoundingClientRect()
  const spaceAbove = rect.top
  const spaceBelow = window.innerHeight - rect.bottom
  placement.value = spaceBelow >= 360 || spaceBelow >= spaceAbove ? 'bottom' : 'top'
}

async function openSelector() {
  open.value = true
  activeIndex.value = -1
  await nextTick()
  updatePlacement()
  searchInput.value?.focus()
}

async function closeSelector(restoreFocus = true) {
  if (!open.value) return
  open.value = false
  query.value = ''
  activeIndex.value = -1
  if (restoreFocus) {
    await nextTick()
    control.value?.focus()
  }
}

function toggleSelector() {
  if (open.value) {
    void closeSelector(false)
  } else {
    void openSelector()
  }
}

function selectDiscipline(option: DisciplineOption) {
  if (option.code !== props.modelValue?.code || option.name !== props.modelValue.name) {
    emit('update:modelValue', { code: option.code, name: option.name })
  }
  void closeSelector()
}

function moveActive(offset: 1 | -1) {
  const count = filteredOptions.value.length
  if (count === 0) return
  activeIndex.value =
    activeIndex.value === -1
      ? offset === 1
        ? 0
        : count - 1
      : (activeIndex.value + offset + count) % count
  void nextTick(() => {
    document
      .getElementById(optionId(activeOption.value?.code ?? ''))
      ?.scrollIntoView?.({ block: 'nearest' })
  })
}

function handleSearchKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    void closeSelector()
    return
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    moveActive(event.key === 'ArrowDown' ? 1 : -1)
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    const selected = activeOption.value ?? (filteredOptions.value.length === 1 ? filteredOptions.value[0] : undefined)
    if (selected) selectDiscipline(selected)
  }
}

function leaveSelector(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && !root.value?.contains(event.relatedTarget)) {
    void closeSelector(false)
  }
}

function handleDocumentClick(event: MouseEvent) {
  if (open.value && event.target instanceof Node && !root.value?.contains(event.target)) {
    void closeSelector()
  }
}

onMounted(() => {
  document.addEventListener('click', handleDocumentClick)
  window.addEventListener('resize', updatePlacement)
  window.visualViewport?.addEventListener('resize', updatePlacement)
  window.visualViewport?.addEventListener('scroll', updatePlacement)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', handleDocumentClick)
  window.removeEventListener('resize', updatePlacement)
  window.visualViewport?.removeEventListener('resize', updatePlacement)
  window.visualViewport?.removeEventListener('scroll', updatePlacement)
})
</script>

<template>
  <div ref="root" class="discipline-selector" :class="{ 'is-open': open }" @focusout="leaveSelector">
    <label :for="controlId">学科专业</label>
    <button
      :id="controlId"
      ref="control"
      type="button"
      class="discipline-selector__control"
      data-action="open-discipline"
      :aria-expanded="open"
      aria-haspopup="listbox"
      :aria-invalid="error ? true : undefined"
      :aria-describedby="`${instanceId}-hint`"
      :aria-controls="open ? listboxId : undefined"
      @click="toggleSelector"
      @keydown.esc="closeSelector()"
    >
      <span v-if="modelValue">
        <code>{{ modelValue.code }}</code>
        {{ modelValue.name }}
      </span>
      <span v-else class="discipline-selector__placeholder">请选择专业代码与名称</span>
      <ArrowDown aria-hidden="true" />
    </button>

    <small v-if="error" :id="`${instanceId}-hint`" data-validation-error role="alert">{{ error }}</small>
    <small v-else :id="`${instanceId}-hint`">{{ hint ?? '按代码或名称搜索，选择与论文最匹配的专业' }}</small>
    <p v-if="options !== undefined && modelValue && !options.some(item => item.code === modelValue?.code)">已保存的历史学科，当前不可新选；提交前请核对学校开放范围。</p>
    <div v-if="open" class="discipline-selector__backdrop" aria-hidden="true" @click="closeSelector()" />
    <div v-if="open" ref="popover" class="discipline-selector__popover" :data-placement="placement">
      <input
        ref="searchInput"
        v-model="query"
        type="search"
        placeholder="搜索专业代码或名称"
        aria-label="搜索专业代码或名称"
        autocomplete="off"
        :aria-controls="listboxId"
        :aria-activedescendant="activeDescendant"
        @keydown="handleSearchKeydown"
      />
      <button type="button" class="discipline-selector__cancel" @click="closeSelector()" @keydown.esc.prevent.stop="closeSelector()">取消</button>
      <div
        :id="listboxId"
        class="discipline-selector__options"
        role="listbox"
        aria-label="专业目录"
      >
        <button
          v-for="(option, index) in filteredOptions"
          :id="optionId(option.code)"
          :key="option.code"
          type="button"
          role="option"
          tabindex="-1"
          :aria-selected="modelValue?.code === option.code"
          :class="{ 'is-active': activeIndex === index }"
          :data-discipline="option.code"
          @mouseenter="activeIndex = index"
          @click="selectDiscipline(option)"
        >
          <code>{{ option.code }}</code>
          <span>{{ option.name }}</span>
        </button>
        <p v-if="filteredOptions.length === 0" data-empty="discipline">没有匹配的专业</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.discipline-selector {
  position: relative;
  display: grid;
  gap: 0.375rem;
  min-width: 0;
}

.discipline-selector > label {
  color: var(--color-text-body);
  font-size: 0.875rem;
  font-weight: 550;
  line-height: 1.5;
}

.discipline-selector small {
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
  line-height: 1.5;
}

.discipline-selector > p { margin: 0; color: var(--color-warning); font-size: 0.8125rem; line-height: 1.5; }
.discipline-selector [data-validation-error] { color: var(--color-danger); }
.discipline-selector__control[aria-invalid="true"] { border-color: var(--color-danger); }
.discipline-selector__backdrop,
.discipline-selector__cancel { display: none; }

.discipline-selector__control {
  display: flex;
  min-height: 2.625rem;
  gap: 0.75rem;
  align-items: center;
  justify-content: space-between;
  padding: 0 0.75rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text-primary);
  font-size: 0.875rem;
  text-align: left;
  cursor: pointer;
  transition: border-color var(--duration-fast);
}

.discipline-selector__control:hover:enabled:not([aria-invalid='true']) { border-color: var(--color-border-hover); }
.discipline-selector__control:disabled { background: var(--color-fill); color: var(--color-text-disabled); cursor: default; }
.discipline-selector__control svg {
  width: 0.875rem;
  height: 0.875rem;
  flex: none;
  color: var(--color-text-tertiary);
  transition: transform var(--duration-fast) var(--ease-standard);
}
.is-open .discipline-selector__control svg { transform: rotate(180deg); }

.discipline-selector.is-open .discipline-selector__control {
  border-color: var(--color-focus);
}

.discipline-selector__control code,
.discipline-selector__options code {
  margin-right: 0.5rem;
  color: var(--color-primary);
  font-family: var(--font-data);
  font-size: 0.75rem;
}

.discipline-selector__placeholder {
  color: var(--color-text-tertiary);
}

.discipline-selector__popover {
  position: absolute;
  z-index: 30;
  inset-inline: 0;
  display: grid;
  gap: 0.375rem;
  padding: 0.5rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  box-shadow: var(--shadow-md);
}

.discipline-selector__popover[data-placement='bottom'] {
  top: calc(100% + 0.375rem);
}

.discipline-selector__popover[data-placement='top'] {
  bottom: calc(100% + 0.375rem);
}

.discipline-selector__popover input {
  height: 2.375rem;
  padding: 0 0.625rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  color: var(--color-text-primary);
  font-size: 0.875rem;
}
.discipline-selector__popover input::placeholder { color: var(--color-text-tertiary); opacity: 1; }
.discipline-selector__popover input:focus-visible { border-color: var(--color-focus); outline-offset: 0; }

.discipline-selector__options {
  display: grid;
  max-height: 18rem;
  overflow-y: auto;
}

.discipline-selector__options button {
  display: flex;
  min-height: 2.5rem;
  align-items: center;
  padding: 0.5rem 0.625rem;
  border: 0;
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text-primary);
  font-size: 0.875rem;
  text-align: left;
  cursor: pointer;
}

.discipline-selector__options button:hover,
.discipline-selector__options button.is-active {
  background: var(--color-surface-hover);
}
.discipline-selector__options button.is-active { box-shadow: inset 0 0 0 1px var(--color-border-hover); }
.discipline-selector__options button[aria-selected='true'] {
  background: var(--color-surface-selected);
  color: var(--color-primary);
  font-weight: 550;
}

.discipline-selector__options p {
  margin: 0;
  padding: 0.75rem;
  color: var(--color-text-secondary);
  font-size: 0.875rem;
}

@media (max-width: 640px) {
  .discipline-selector__backdrop {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 29;
    background: var(--color-overlay);
  }

  .discipline-selector__popover,
  .discipline-selector__popover[data-placement='top'],
  .discipline-selector__popover[data-placement='bottom'] {
    position: fixed;
    inset: calc(var(--visible-top, 0px) + max(1rem, env(safe-area-inset-top))) .75rem auto;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: auto minmax(0, 1fr);
    max-height: min(75dvh, calc(var(--visible-height, 100dvh) - 2rem - env(safe-area-inset-top)));
    padding: 0.75rem;
    box-shadow: var(--shadow-lg);
  }

  .discipline-selector__popover input { min-width: 0; height: 2.75rem; font-size: 1rem; }
  .discipline-selector__cancel { display: block; min-width: 2.75rem; color: var(--color-primary); font-size: 0.875rem; font-weight: 550; }
  .discipline-selector__options {
    grid-column: 1 / -1;
    max-height: none;
    overscroll-behavior: contain;
  }
  .discipline-selector__options button { min-height: 2.75rem; }
}
</style>
