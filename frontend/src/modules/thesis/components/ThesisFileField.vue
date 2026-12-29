<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'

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
        <strong>{{ label }}</strong>
        <small v-if="demoEnabled">仅支持 PDF；这里只保存文件元数据，不保存文件正文。</small>
        <small v-else-if="!current">{{ cleared ? '服务器仍保留原文件' : '未上传 · 仅支持 PDF' }}</small>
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
      <span aria-hidden="true">PDF</span>
      <div>
        <b data-file-name :title="current.name">{{ current.name }}</b>
        <small>
          <template v-if="!demoEnabled">{{ pending ? '待上传' : '已上传' }}</template>
          <template v-if="current.size > 0">{{ demoEnabled ? '' : ' · ' }}{{ current.size < 1024 ? current.size + ' B' : (current.size / 1024).toFixed(1) + ' KB' }}</template>
          <template v-if="demoEnabled"> · {{ current.mimeType }}</template>
        </small>
      </div>
      <button type="button" data-action="delete-file" :class="{ destructive: demoEnabled }" @click="resetSelection(null)">
        {{ demoEnabled ? '删除' : pending ? '取消本次选择' : '仅从表单移除' }}
      </button>
    </div>
    <div v-else-if="cleared" class="file-field__meta">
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
  padding: 1rem;
  border: 1px solid #d7e0e7;
  background: #fbfcfd;
}

.file-field--warning {
  border-color: #d7a84b;
  background: #fffaf0;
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
  gap: 0.2rem;
  min-width: 0;
}

.file-field small {
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
}

.file-field__choose {
  flex: none;
  padding: 0.45rem 0.65rem;
  border: 1px solid #aab8c4;
  background: white;
  color: #2d4d66;
  font-size: 0.75rem;
  font-weight: 650;
  cursor: pointer;
}

.file-field__choose:focus-within {
  outline: 2px solid var(--color-primary);
  outline-offset: 3px;
}

.file-field__choose input {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
}

.file-field__progress {
  position: relative;
  overflow: hidden;
  padding: 0.35rem 0.5rem;
  background: #e7edf2;
  color: #344b5e;
  font-size: 0.6875rem;
}

.file-field__progress span {
  position: absolute;
  inset: 0 auto 0 0;
  background: rgb(45 111 158 / 0.2);
}

.file-field__meta {
  justify-content: start;
}

.file-field__meta > span {
  padding: 0.45rem 0.35rem;
  background: #a3342f;
  color: white;
  font-size: 0.625rem;
  font-weight: 750;
}

.file-field__meta b {
  overflow: hidden;
  max-width: 22rem;
  color: #263744;
  font-size: 0.8125rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-field__meta button {
  flex: none;
  margin-left: auto;
  border: 0;
  background: transparent;
  color: var(--color-primary);
  font-size: .8125rem;
  min-height: 2.25rem;
  cursor: pointer;
}

.file-field__meta button.destructive { color: var(--color-danger) }

.file-field__error,
.file-field__warning {
  margin: 0;
  color: var(--color-danger);
  font-size: 0.8125rem;
}
</style>
