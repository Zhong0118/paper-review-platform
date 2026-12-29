<script setup lang="ts">
import { ref, useId } from 'vue'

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
          ×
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
  color: #4a5965;
  font-size: 0.8125rem;
  font-weight: 650;
  line-height: 1.5;
}

.keyword-input__box {
  display: flex;
  min-width: 0;
  min-height: 2.625rem;
  flex-wrap: wrap;
  gap: 0.375rem;
  align-items: center;
  padding: 0.375rem;
  border: 1px solid #cbd4dc;
  border-radius: 0.375rem;
  background: #fbfcfe;
}

.keyword-input__box:focus-within {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.keyword-tag {
  display: inline-flex;
  max-width: 100%;
  overflow-wrap: anywhere;
  min-height: 1.75rem;
  align-items: center;
  gap: 0.25rem;
  padding: 0.125rem 0.375rem 0.125rem 0.5rem;
  border: 1px solid #bfd0e1;
  border-radius: 999px;
  background: #e8f0f9;
  color: #123d6b;
  font-size: 0.75rem;
}

.keyword-tag button {
  flex: none;
  width: 1.25rem;
  height: 1.25rem;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: #536c83;
  cursor: pointer;
}

.keyword-tag button:hover {
  background: #cfdeec;
}

.keyword-input input {
  min-width: min(7rem, 100%);
  min-height: 1.875rem;
  flex: 1;
  padding: 0 0.375rem;
  border: 0;
  outline: 0;
  background: transparent;
}

.keyword-input small {
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
  line-height: 1.5;
}

.keyword-input [data-validation-error] {
  color: var(--color-danger);
}

.keyword-input__box:has([aria-invalid="true"]) {
  border-color: var(--color-danger);
}
</style>
