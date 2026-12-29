<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId } from 'vue'

import type { StudentObjectionInput, ThesisFileMeta } from '@/demo/types'
import ObjectionPublication from './ObjectionPublication.vue'

const props = withDefaults(defineProps<{ pending?: boolean; allowAttachments?: boolean; initialInput?: StudentObjectionInput; publicationNo?: number }>(), {
  pending: false,
  allowAttachments: true,
})
const emit = defineEmits<{ 'request-submit': [input: StudentObjectionInput] }>()

const reason = ref(props.initialInput?.reason ?? '')
const request = ref(props.initialInput?.request ?? '')
const attachment = ref<ThesisFileMeta | null>(null)
const reasonError = ref('')
const requestError = ref('')
const progress = ref(0)
const input = ref<HTMLInputElement>()
const reasonField = ref<HTMLTextAreaElement>()
const requestField = ref<HTMLTextAreaElement>()
const errorId = useId()
const reasonErrorId = `${errorId}-reason`
const requestErrorId = `${errorId}-request`
let validationRun = 0
let validationTimer: number | undefined

const attachmentFailed = computed(() => attachment.value?.validationStatus === 'INVALID')
const submissionDisabled = computed(
  () => props.pending || attachmentFailed.value || attachment.value?.validationStatus === 'PENDING',
)

function createId() {
  return globalThis.crypto?.randomUUID?.() ?? `objection-file-${Date.now()}-${Math.random()}`
}

function cancelValidation() {
  validationRun += 1
  if (validationTimer !== undefined) window.clearTimeout(validationTimer)
  validationTimer = undefined
}

function chooseFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  cancelValidation()
  const currentRun = validationRun
  progress.value = 50
  attachment.value = {
    id: createId(),
    name: file.name,
    size: file.size,
    mimeType: file.type || 'application/pdf',
    purpose: 'OBJECTION',
    validationStatus: 'PENDING',
  }

  validationTimer = window.setTimeout(() => {
    if (currentRun !== validationRun || !attachment.value) return
    validationTimer = undefined
    const validPdf =
      file.type === 'application/pdf' || (!file.type && file.name.toLowerCase().endsWith('.pdf'))
    attachment.value = {
      ...attachment.value,
      validationStatus: validPdf ? 'VALID' : 'INVALID',
    }
    progress.value = validPdf ? 100 : 0
  }, 20)
}

function requestSubmission() {
  if (submissionDisabled.value) return
  reasonError.value = reason.value.trim() ? '' : '请填写异议理由。'
  requestError.value = request.value.trim() ? '' : '请填写处理诉求。'
  if (reasonError.value) {
    void nextTick(() => reasonField.value?.focus())
    return
  }
  if (requestError.value) {
    void nextTick(() => requestField.value?.focus())
    return
  }
  emit('request-submit', {
    reason: reason.value.trim(),
    request: request.value.trim(),
    attachments: attachment.value?.validationStatus === 'VALID' ? [{ ...attachment.value }] : [],
  })
}

function reset() {
  cancelValidation()
  reason.value = ''
  request.value = ''
  attachment.value = null
  progress.value = 0
  reasonError.value = ''
  requestError.value = ''
  if (input.value) input.value.value = ''
}

const dirty = computed(() => Boolean(reason.value.trim() || request.value.trim() || attachment.value))
defineExpose({ reset, dirty })
onBeforeUnmount(cancelValidation)
</script>

<template>
  <form data-objection-form class="objection-form" @submit.prevent="requestSubmission">
    <header>
      <h2>异议登记 <ObjectionPublication v-if="publicationNo" :number="publicationNo" /></h2>
      <p>异议提交后不可撤回，学校将按公开流程受理并反馈结论。</p>
    </header>

    <div class="objection-form__fields">
      <label>
        <span>异议理由 <b>*</b></span>
        <textarea
          ref="reasonField"
          v-model="reason"
          name="reason"
          rows="4"
          :aria-invalid="reasonError ? 'true' : undefined"
          :aria-describedby="reasonError ? reasonErrorId : undefined"
          @input="reasonError = ''"
        ></textarea>
        <p
          v-if="reasonError"
          :id="reasonErrorId"
          class="objection-form__error"
          data-error-for="reason"
          role="alert"
        >
          {{ reasonError }}
        </p>
      </label>
      <label>
        <span>处理诉求 <b>*</b></span>
        <textarea
          ref="requestField"
          v-model="request"
          name="request"
          rows="4"
          :aria-invalid="requestError ? 'true' : undefined"
          :aria-describedby="requestError ? requestErrorId : undefined"
          @input="requestError = ''"
        ></textarea>
        <p
          v-if="requestError"
          :id="requestErrorId"
          class="objection-form__error"
          data-error-for="request"
          role="alert"
        >
          {{ requestError }}
        </p>
      </label>
    </div>

    <div v-if="allowAttachments" class="objection-form__attachment">
      <div>
        <strong>异议附件（选填）</strong>
        <small>仅保存 PDF 的文件名、大小、MIME 类型和模拟校验状态。</small>
      </div>
      <label class="objection-form__choose">
        {{ attachment ? '重新选择附件' : '选择附件' }}
        <input ref="input" type="file" accept="application/pdf,.pdf" @change="chooseFile" />
      </label>
    </div>

    <p v-if="allowAttachments && progress > 0 && progress < 100" data-objection-upload-progress>
      正在校验 {{ progress }}%
    </p>
    <p
      v-if="allowAttachments && attachment"
      class="objection-form__file"
      :data-file-status="attachment.validationStatus"
    >
      <span>{{ attachment.name }}</span>
      <b v-if="attachmentFailed">上传失败</b>
      <b v-else-if="attachment.validationStatus === 'VALID'">校验通过</b>
      <b v-else>校验中</b>
    </p>
    <footer>
      <button type="submit" data-action="submit-objection" :disabled="submissionDisabled">
        {{ pending ? '正在提交…' : '提交异议' }}
      </button>
    </footer>
  </form>
</template>

<style scoped>
.objection-form {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text-body);
  font-size: 0.875rem;
}

.objection-form > :is(header, footer, p, .objection-form__fields, .objection-form__attachment) {
  margin: 0;
  padding: 0.875rem 1rem;
}

.objection-form > header {
  border-bottom: 1px solid var(--color-border);
}

.objection-form h2 {
  display: flex;
  flex-wrap: wrap;
  gap: 0 0.5rem;
  align-items: baseline;
  margin: 0;
  color: var(--color-text-strong);
  font-size: 1rem;
  font-weight: 600;
}

.objection-form header p,
.objection-form small {
  margin: 0.25rem 0 0;
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
  line-height: 1.6;
}

.objection-form__fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1rem;
}

.objection-form__fields label {
  display: grid;
  gap: 0.375rem;
  align-content: start;
  min-width: 0;
}

.objection-form__fields label > span {
  font-weight: 550;
}

.objection-form__fields b,
.objection-form__error,
.objection-form__file b {
  color: var(--color-danger);
}

.objection-form__error {
  margin: 0;
  font-size: 0.8125rem;
}

.objection-form textarea {
  min-width: 0;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text-primary);
  line-height: 1.7;
  resize: vertical;
  transition: border-color var(--duration-fast);
}

.objection-form textarea:hover {
  border-color: var(--color-border-hover);
}

.objection-form textarea:focus-visible {
  border-color: var(--color-focus);
  outline-offset: 0;
}

.objection-form textarea[aria-invalid='true'] {
  border-color: var(--color-danger);
}

.objection-form__attachment,
.objection-form__file {
  display: flex;
  gap: 0.75rem;
  align-items: center;
  justify-content: space-between;
  border-top: 1px solid var(--color-border);
}

.objection-form__attachment div {
  display: grid;
}

.objection-form__choose {
  flex: none;
  padding: 0.4rem 0.75rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  font-weight: 550;
  cursor: pointer;
}

.objection-form__choose:focus-within {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}

.objection-form__choose input {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

.objection-form__file b {
  font-size: 0.75rem;
  font-weight: 550;
}

.objection-form__file[data-file-status='VALID'] b {
  color: var(--color-success);
}

.objection-form > footer {
  display: flex;
  justify-content: flex-end;
  border-top: 1px solid var(--color-border);
}

.objection-form button {
  min-height: 2.5rem;
  padding: 0 1.25rem;
  border: 1px solid var(--color-primary);
  border-radius: var(--radius-sm);
  background: var(--color-primary);
  color: var(--color-text-inverse);
  font-weight: 550;
  cursor: pointer;
  transition: background-color var(--duration-fast), border-color var(--duration-fast);
}

.objection-form button:hover:enabled {
  border-color: var(--color-primary-hover);
  background: var(--color-primary-hover);
}

.objection-form button:disabled {
  opacity: 0.55;
  cursor: default;
}

@media (max-width: 640px) {
  .objection-form__fields {
    grid-template-columns: minmax(0, 1fr);
  }

  .objection-form__attachment,
  .objection-form__file {
    align-items: start;
    flex-direction: column;
  }

  .objection-form button {
    width: 100%;
  }
}
</style>
