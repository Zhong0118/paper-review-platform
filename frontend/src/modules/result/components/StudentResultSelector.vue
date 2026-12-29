<script setup lang="ts">
import type { StudentThesisDetail } from '@/demo/types'

defineProps<{ theses: StudentThesisDetail[]; modelValue: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
</script>

<template>
  <label class="result-selector">
    <span>选择本人论文</span>
    <select
      data-student-result-selector
      :value="modelValue"
      @change="emit('update:modelValue', ($event.target as HTMLSelectElement).value)"
    >
      <option v-for="thesis in theses" :key="thesis.id" :value="thesis.id">
        {{ thesis.title || '未命名论文' }} · {{ thesis.anonymousId }}
      </option>
    </select>
  </label>
</template>

<style scoped>
.result-selector {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 0.75rem;
  align-items: center;
}

.result-selector span {
  color: var(--color-text-body);
  font-size: 0.875rem;
  font-weight: 550;
}

.result-selector select {
  width: 100%;
  min-width: 0;
  height: 2.5rem;
  padding: 0 0.75rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text-primary);
  font-size: 0.875rem;
  text-overflow: ellipsis;
  cursor: pointer;
  transition: border-color var(--duration-fast);
}

.result-selector select:hover { border-color: var(--color-border-hover); }
.result-selector select:focus-visible { border-color: var(--color-focus); outline-offset: 0; }

@media (max-width: 640px) {
  .result-selector {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.25rem;
  }
}
</style>
