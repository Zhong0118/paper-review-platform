<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'

import { Document } from '@element-plus/icons-vue'
import type { ThesisFileMeta } from '@/demo/types'

const props = withDefaults(
  defineProps<{
    label: string
    purpose: ThesisFileMeta['purpose']
    modelValue?: ThesisFileMeta | null
    pending?: boolean
    cleared?: ThesisFileMeta
    fieldError?: string
    identityTokens?: string[]
  }>(),
  { modelValue: null, identityTokens: () => [] },
)
const emit = defineEmits<{
  'update:modelValue': [value: ThesisFileMeta | null]
  'native-file': [value: { purpose: ThesisFileMeta['purpose']; file: File }]
}>()

const demoEnabled = import.meta.env.VITE_DEMO_MODE === 'true'
const input = ref<HTMLInputElement>()
const progress = ref(0)
const error = ref('')
const errorId = useId()
let validationRun = 0
let validationTimer: number | undefined
const selected = ref<ThesisFileMeta | null>(props.modelValue)
const current = computed(() => selected.value)
const state = computed(() => {
  if (demoEnabled) return undefined
  if (current.value) return props.pending ? { tone: 'warning', label: '待上传' } : { tone: 'success', label: '已上传' }
  return { tone: 'neutral', label: props.cleared ? '已移出表单' : '未上传' }
})
const chooseLabel = computed(() => current.value ? '重新选择' : error.value ? '重新选择 PDF' : '选择 PDF')
const hasAnonymousRisk = computed(
  () => props.purpose === 'EXPERT_REVIEW' && current.value?.validationStatus === 'REVIEW_REQUIRED',
)
const hasValidationFailure = computed(() => current.value?.validationStatus === 'INVALID')
const displayedError = computed(() =>
  error.value || props.fieldError || (hasValidationFailure.value ? '文件校验失败，请重新选择 PDF。' : ''),
)

watch(
  () => props.modelValue,
  (value) => {
    selected.value = value
  },
)

function createId() {
  return globalThis.crypto?.randomUUID?.() ?? `file-${Date.now()}-${Math.random()}`
}

function cancelValidation() {
  validationRun += 1
  if (validationTimer !== undefined) window.clearTimeout(validationTimer)
  validationTimer = undefined
}

function onFileChange(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  cancelValidation()
  const currentRun = validationRun
  error.value = ''
  progress.value = 50

  validationTimer = window.setTimeout(() => {
    if (currentRun !== validationRun) return
    validationTimer = undefined
    const isPdf =
      file.type === 'application/pdf' || (!file.type && file.name.toLowerCase().endsWith('.pdf'))
    if (!isPdf) {
      progress.value = 0
      error.value = '文件校验失败，请重新选择 PDF。'
      if (input.value) input.value.value = ''
      return
    }

    const identityRisk =
      props.purpose === 'EXPERT_REVIEW' &&
      [...props.identityTokens, '致谢'].some((token) => token && file.name.includes(token))
    const meta: ThesisFileMeta = {
      id: createId(),
      name: file.name,
      size: file.size,
      mimeType: file.type || 'application/pdf',
      purpose: props.purpose,
      validationStatus: identityRisk ? 'REVIEW_REQUIRED' : 'VALID',
    }
    selected.value = meta
    emit('update:modelValue', meta)
    emit('native-file', { purpose: props.purpose, file })
    progress.value = 100
  }, 20)
}

function resetSelection(file: ThesisFileMeta | null) {
  cancelValidation()
  error.value = ''
  progress.value = 0
  if (input.value) input.value.value = ''
  selected.value = file
  emit('update:modelValue', file)
  input.value?.focus()
}

onBeforeUnmount(cancelValidation)
</script>

<template>
  <section
    class="file-field"
    :class="{ 'file-field--warning': hasAnonymousRisk || hasValidationFailure }"
    :data-validation-status="current?.validationStatus"
  >
    <div class="file-field__heading">
      <div>
        <strong>{{ label }}<span v-if="state" class="file-field__state" :data-tone="state.tone">{{ state.label }}</span></strong>
        <small v-if="demoEnabled">仅支持 PDF；这里只保存文件元数据，不保存文件正文。</small>
        <small v-else-if="!current">{{ cleared ? '服务器仍保留原文件' : '仅支持 PDF' }}</small>
      </div>
      <label class="file-field__choose">
        {{ chooseLabel }}
        <input ref="input" type="file" accept="application/pdf,.pdf" :aria-label="`${chooseLabel} ${label}`"
          :aria-invalid="!!displayedError" :aria-describedby="displayedError ? errorId : undefined" @change="onFileChange" />
      </label>
    </div>

    <div v-if="progress > 0 && progress < 100" class="file-field__progress" data-file-progress>
      <span :style="{ width: `${progress}%` }"></span>
      正在校验 {{ progress }}%
    </div>

    <p v-if="displayedError" :id="errorId" class="file-field__error" data-validation-error role="alert">{{ displayedError }}</p>

    <div v-if="current" class="file-field__meta">
      <Document aria-hidden="true" />
      <div>
        <b data-file-name :title="current.name">{{ current.name }}</b>
        <small v-if="demoEnabled || pending || current.size > 0">
          <template v-if="!demoEnabled && pending">保存草稿后上传</template>
          <template v-if="current.size > 0">{{ demoEnabled || !pending ? '' : ' · ' }}{{ current.size < 1024 ? current.size + ' B' : (current.size / 1024).toFixed(1) + ' KB' }}</template>
          <template v-if="demoEnabled"> · {{ current.mimeType }}</template>
        </small>
      </div>
      <button type="button" data-action="delete-file" :class="{ destructive: demoEnabled }" @click="resetSelection(null)">
        {{ demoEnabled ? '删除' : pending ? '取消本次选择' : '仅从表单移除' }}
      </button>
    </div>
    <div v-else-if="cleared" class="file-field__meta file-field__meta--cleared">
      <Document aria-hidden="true" />
      <div><b :title="cleared.name">{{ cleared.name }}</b></div>
      <button type="button" data-action="restore-file" @click="resetSelection(cleared)">恢复使用</button>
    </div>

    <p v-if="hasAnonymousRisk" class="file-field__warning" role="alert">
      {{ demoEnabled ? '请检查文件名和正文中的身份线索；当前只检查文件名，正文尚未自动检测。' : '文件名存在疑似身份线索 请查看匿名材料检测报告并核对正文' }}
    </p>
  </section>
</template>

<style scoped>
.file-field {
  display: grid;
  gap: 0.75rem;
  min-width: 0;
  padding: 0.875rem 1rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-paper);
}

.file-field--warning {
  border-color: var(--color-status-warning-border);
}

.file-field__heading,
.file-field__meta {
  display: flex;
  gap: 0.75rem;
  align-items: center;
  justify-content: space-between;
}

.file-field__heading div,
.file-field__meta div {
  display: grid;
  gap: 0.125rem;
  min-width: 0;
}

.file-field strong {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 0.5rem;
  align-items: center;
  color: var(--color-text-strong);
  font-size: 0.875rem;
  font-weight: 600;
}

.file-field__state {
  padding: 0.0625rem 0.5rem;
  border: 1px solid var(--color-status-neutral-border);
  border-radius: var(--radius-xs);
  background: var(--color-status-neutral-bg);
  color: var(--color-status-neutral-fg);
  font-size: 0.75rem;
  font-weight: 550;
  line-height: 1.25rem;
}

.file-field__state[data-tone='success'] {
  border-color: var(--color-status-success-border);
  background: var(--color-status-success-bg);
  color: var(--color-status-success-fg);
}

.file-field__state[data-tone='warning'] {
  border-color: var(--color-status-warning-border);
  background: var(--color-status-warning-bg);
  color: var(--color-status-warning-fg);
}

.file-field small {
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
  font-variant-numeric: tabular-nums;
}

.file-field__choose {
  position: relative;
  display: inline-flex;
  min-height: var(--control-height);
  flex: none;
  align-items: center;
  padding: 0 0.75rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-primary);
  font-size: 0.875rem;
  font-weight: 550;
  cursor: pointer;
  transition: border-color var(--duration-fast), background-color var(--duration-fast);
}

.file-field__choose:hover {
  border-color: var(--color-border-hover);
  background: var(--color-surface-hover);
}

.file-field__choose:focus-within {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}

.file-field__choose input {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

.file-field__progress {
  position: relative;
  overflow: hidden;
  padding: 0.375rem 0.5rem;
  border-radius: var(--radius-xs);
  background: var(--color-fill);
  color: var(--color-text-body);
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
}

.file-field__progress span {
  position: absolute;
  inset: 0 auto 0 0;
  background: var(--color-primary-border);
  opacity: 0.45;
}

.file-field__meta {
  justify-content: start;
  padding-top: 0.625rem;
  border-top: 1px solid var(--color-border-subtle);
}

.file-field__meta > svg {
  width: 1.125rem;
  height: 1.125rem;
  flex: none;
  color: var(--color-primary);
}

.file-field__meta--cleared :is(svg, b) {
  color: var(--color-text-secondary);
}

.file-field__meta b {
  overflow: hidden;
  color: var(--color-text-primary);
  font-size: 0.875rem;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-field__meta button {
  min-height: 2.25rem;
  flex: none;
  margin-left: auto;
  color: var(--color-primary);
  font-size: 0.8125rem;
  font-weight: 550;
  cursor: pointer;
}

.file-field__meta [data-action='delete-file'] {
  color: var(--color-status-warning-fg);
}

.file-field__meta button.destructive {
  color: var(--color-danger);
}

.file-field__meta button:hover {
  text-decoration: underline;
  text-underline-offset: 0.25em;
}

.file-field__error,
.file-field__warning {
  margin: 0;
  color: var(--color-danger);
  font-size: 0.8125rem;
  line-height: 1.6;
}

.file-field__warning {
  color: var(--color-warning);
}

@media (max-width: 640px) {
  .file-field__choose,
  .file-field__meta button { min-height: 2.5rem; }
}
</style>
