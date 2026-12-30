<script setup lang="ts">
import { computed, ref, useId } from 'vue'

import type { StudentDraftInput, ThesisFileMeta } from '@/demo/types'

import DisciplineSelector from './DisciplineSelector.vue'
import KeywordTagInput from './KeywordTagInput.vue'
import ThesisFileField from './ThesisFileField.vue'

export type ValidationField = 'title' | 'abstract' | 'discipline' | 'keywords' | 'original' | 'anonymous'

const props = defineProps<{
  modelValue: StudentDraftInput
  disciplineOptions?: Array<{code:string;name:string}>
  identityTokens: string[]
  pendingUploads?: Partial<Record<ThesisFileMeta['purpose'], File>>
  clearedMaterials?: ThesisFileMeta[]
  fieldError?: {field: ValidationField; message: string}
}>()
const emit = defineEmits<{
  'update:modelValue': [value: StudentDraftInput, field: keyof StudentDraftInput]
  'native-file': [value: { purpose: ThesisFileMeta['purpose']; file: File }]
}>()
const root = ref<HTMLElement>()
const errorId = useId()

const originalFile = computed(
  () => props.modelValue.files.find((file) => file.purpose === 'SCHOOL_ARCHIVE') ?? null,
)
const anonymousFile = computed(
  () => props.modelValue.files.find((file) => file.purpose === 'EXPERT_REVIEW') ?? null,
)
const selectedDiscipline = computed(() =>
  props.modelValue.discipline.code ? props.modelValue.discipline : undefined,
)

function updateField<K extends keyof StudentDraftInput>(key: K, value: StudentDraftInput[K]) {
  emit('update:modelValue', { ...props.modelValue, [key]: value }, key)
}

function updateFile(purpose: ThesisFileMeta['purpose'], file: ThesisFileMeta | null) {
  const remaining = props.modelValue.files.filter((item) => item.purpose !== purpose)
  updateField('files', file ? [...remaining, file] : remaining)
}

function errorFor(field: ValidationField) {
  return props.fieldError?.field === field ? props.fieldError.message : undefined
}

function focusField(field: ValidationField) {
  const selectors = {
    title: 'input[name="title"]',
    abstract: 'textarea[name="abstract"]',
    discipline: '[data-action="open-discipline"]',
    keywords: '#keyword-draft',
    original: '[data-file-purpose="SCHOOL_ARCHIVE"] input[type="file"]',
    anonymous: '[data-file-purpose="EXPERT_REVIEW"] input[type="file"]',
  }
  const target = root.value?.querySelector<HTMLElement>(selectors[field])
  target?.focus()
  target?.scrollIntoView?.({ block: 'center' })
}

defineExpose({ focusField })
</script>

<template>
  <div ref="root" class="material-editor" :class="{ live: pendingUploads }">
    <section class="material-editor__section">
      <header>
        <h2>论文基本信息</h2>
      </header>
      <div class="material-editor__form">
        <label class="material-editor__wide">
          <span>论文题目</span>
          <input
            name="title"
            :aria-invalid="fieldError?.field === 'title'"
            :aria-describedby="fieldError?.field === 'title' ? errorId : undefined"
            :value="modelValue.title"
            @input="updateField('title', ($event.target as HTMLInputElement).value)"
          />
          <small v-if="fieldError?.field === 'title'" :id="errorId" data-validation-error role="alert">{{ fieldError.message }}</small>
        </label>
        <label class="material-editor__wide">
          <span>论文摘要</span>
          <textarea
            name="abstract"
            rows="6"
            :aria-invalid="fieldError?.field === 'abstract'"
            :aria-describedby="fieldError?.field === 'abstract' ? errorId : undefined"
            :value="modelValue.abstract"
            @input="updateField('abstract', ($event.target as HTMLTextAreaElement).value)"
          ></textarea>
          <small v-if="fieldError?.field === 'abstract'" :id="errorId" data-validation-error role="alert">{{ fieldError.message }}</small>
        </label>
        <slot name="discipline" :error="errorFor('discipline')">
          <DisciplineSelector
            :options="disciplineOptions"
            :error="errorFor('discipline')"
            :model-value="selectedDiscipline"
            @update:model-value="updateField('discipline', $event)"
          />
        </slot>
        <KeywordTagInput
          :error="errorFor('keywords')"
          :model-value="modelValue.keywords"
          @update:model-value="updateField('keywords', $event)"
        />
      </div>
    </section>

    <section class="material-editor__section">
      <header>
        <h2>论文材料</h2>
        <slot name="file-actions" />
      </header>
      <div class="material-editor__files">
        <div data-file-purpose="SCHOOL_ARCHIVE">
          <ThesisFileField
            label="原始论文（学校侧留存）"
            purpose="SCHOOL_ARCHIVE"
            :cleared="clearedMaterials?.find(file => file.purpose === 'SCHOOL_ARCHIVE')"
            :field-error="errorFor('original')"
            :pending="!!pendingUploads?.SCHOOL_ARCHIVE"
            :model-value="originalFile"
            @update:model-value="updateFile('SCHOOL_ARCHIVE', $event)"
            @native-file="emit('native-file', $event)"
          />
        </div>
        <div data-file-purpose="EXPERT_REVIEW">
          <ThesisFileField
            label="匿名版论文（专家评阅）"
            purpose="EXPERT_REVIEW"
            :cleared="clearedMaterials?.find(file => file.purpose === 'EXPERT_REVIEW')"
            :field-error="errorFor('anonymous')"
            :pending="!!pendingUploads?.EXPERT_REVIEW"
            :model-value="anonymousFile"
            :identity-tokens="identityTokens"
            @update:model-value="updateFile('EXPERT_REVIEW', $event)"
            @native-file="emit('native-file', $event)"
          />
          <p class="anonymous-hint">请移除姓名、导师、致谢等身份信息</p>
        </div>
      </div>
    </section>
    <div v-if="$slots.inspection" class="material-editor__inspection">
      <slot name="inspection" />
    </div>
  </div>
</template>

<style scoped>
.material-editor {
  display: grid;
  gap: 1rem;
}

.material-editor__section {
  min-width: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
}

.material-editor__section > header {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 0.75rem;
  align-items: center;
  min-height: 3rem;
  padding: 0.5rem 1rem;
  border-bottom: 1px solid var(--color-border);
}

.material-editor__section h2 {
  margin: 0;
  color: var(--color-text-strong);
  font-size: 1rem;
  font-weight: 600;
}

.material-editor__form,
.material-editor__files {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1rem;
  padding: 1rem;
}

.material-editor__files {
  gap: 0.75rem 1rem;
}

.material-editor__wide {
  grid-column: 1 / -1;
}

.material-editor__form label {
  display: grid;
  gap: 0.375rem;
  min-width: 0;
}

.material-editor__form label span {
  color: var(--color-text-body);
  font-size: 0.875rem;
  font-weight: 550;
}

.material-editor__wide :is(input, textarea) {
  min-width: 0;
  min-height: 2.625rem;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text-primary);
  font-size: 0.875rem;
  line-height: 1.7;
  transition: border-color var(--duration-fast);
}

.material-editor__wide :is(input, textarea):hover {
  border-color: var(--color-border-hover);
}

.material-editor__wide :is(input, textarea):focus-visible {
  border-color: var(--color-focus);
  outline-offset: 0;
}

.material-editor__form textarea {
  resize: vertical;
}

.material-editor__form [data-validation-error] {
  color: var(--color-danger);
  font-size: 0.8125rem;
}

.material-editor__wide [aria-invalid='true'] {
  border-color: var(--color-danger);
}

.anonymous-hint {
  margin: 0.5rem 0 0;
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
}

.material-editor__inspection {
  min-width: 0;
  overflow-wrap: anywhere;
}

.material-editor__inspection :deep([role='alert']) {
  color: var(--color-danger);
  font-size: 0.8125rem;
}

@media (min-width: 1100px) {
  .material-editor.live {
    grid-template-columns: minmax(0, 3fr) minmax(24rem, 2fr);
    align-items: start;
  }

  .live .material-editor__files {
    grid-template-columns: minmax(0, 1fr);
  }

  .material-editor.live:has(.material-editor__inspection):not(:has(.pdf-preview, .finding-group)) {
    grid-template-rows: auto 1fr;
  }

  .material-editor.live:has(.material-editor__inspection):not(:has(.pdf-preview, .finding-group)) > .material-editor__section:first-child {
    grid-row: span 2;
  }

  .material-editor__inspection:has(.pdf-preview, .finding-group) {
    grid-column: 1 / -1;
  }
}

@media (max-width: 760px) {
  .material-editor__form,
  .material-editor__files {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
