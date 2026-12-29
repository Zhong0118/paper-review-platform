<script setup lang="ts">
import { ref, useId } from 'vue'
import { Close } from '@element-plus/icons-vue'

const props = defineProps<{ modelValue: string[]; error?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: string[]] }>()
const draft = ref('')
const limitError = ref('')
const hintId = useId()

function commitDraft() {
  const additions = draft.value
    .split(/[；;]/)
    .map((keyword) => keyword.trim())
    .filter(Boolean)
  const nextValue = [...new Set([...props.modelValue, ...additions])]
  if (nextValue.length > 5) {
    limitError.value = '最多填写 5 个关键词，请先删除已有关键词。'
    return
  }
  limitError.value = ''
  if (additions.length > 0) emit('update:modelValue', nextValue)
  draft.value = ''
}

function removeKeyword(keyword: string) {
  limitError.value = ''
  emit(
    'update:modelValue',
    props.modelValue.filter((item) => item !== keyword),
  )
}
</script>

<template>
  <div class="keyword-input">
    <label for="keyword-draft">关键词</label>
    <div class="keyword-input__box">
      <span v-for="keyword in modelValue" :key="keyword" class="keyword-tag">
        {{ keyword }}
        <button
          type="button"
          :aria-label="`删除关键词 ${keyword}`"
          :data-remove-keyword="keyword"
          @click="removeKeyword(keyword)"
        >
          <Close aria-hidden="true" />
        </button>
      </span>
      <input
        id="keyword-draft"
        v-model="draft"
        placeholder="添加关键词"
        :aria-describedby="limitError || error ? `${hintId}-error ${hintId}` : hintId"
        :aria-invalid="!!(limitError || error)"
        @keydown.enter.prevent="commitDraft"
        @blur="commitDraft"
      />
    </div>
    <small v-if="limitError || error" :id="`${hintId}-error`" data-validation-error role="alert">{{ limitError || error }}</small>
    <small :id="hintId">按回车添加，多个词用分号隔开，最多 5 个</small>
  </div>
</template>

<style scoped>
.keyword-input {
  display: grid;
  min-width: 0;
  align-content: start;
  gap: 0.375rem;
}

.keyword-input > label {
  color: var(--color-text-body);
  font-size: 0.875rem;
  font-weight: 550;
  line-height: 1.5;
}

.keyword-input__box {
  display: flex;
  min-width: 0;
  min-height: 2.625rem;
  flex-wrap: wrap;
  gap: 0.375rem;
  align-items: center;
  padding: 0.3125rem 0.375rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  transition: border-color var(--duration-fast);
}

.keyword-input__box:hover {
  border-color: var(--color-border-hover);
}

.keyword-input__box:focus-within {
  border-color: var(--color-focus);
  outline: 2px solid var(--color-focus);
}

.keyword-tag {
  display: inline-flex;
  max-width: 100%;
  min-height: 1.75rem;
  align-items: center;
  gap: 0.125rem;
  padding: 0 0.125rem 0 0.5rem;
  border: 1px solid var(--color-status-primary-border);
  border-radius: var(--radius-xs);
  background: var(--color-status-primary-bg);
  color: var(--color-status-primary-fg);
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}

.keyword-tag button {
  display: grid;
  width: 1.5rem;
  height: 1.5rem;
  flex: none;
  place-items: center;
  border-radius: var(--radius-xs);
  color: inherit;
  cursor: pointer;
  transition: background-color var(--duration-fast);
}

.keyword-tag button:hover {
  background: var(--color-primary-border);
}

.keyword-tag svg {
  width: 0.75rem;
  height: 0.75rem;
}

.keyword-input input {
  min-width: min(7rem, 100%);
  min-height: 1.875rem;
  flex: 1;
  padding: 0 0.375rem;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--color-text-primary);
  font-size: 0.875rem;
}

.keyword-input input::placeholder {
  color: var(--color-text-tertiary);
  opacity: 1;
}

.keyword-input small {
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
  line-height: 1.5;
}

.keyword-input [data-validation-error] {
  color: var(--color-danger);
}

.keyword-input__box:has([aria-invalid='true']) {
  border-color: var(--color-danger);
}
</style>
