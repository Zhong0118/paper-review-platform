<script lang="ts">
export type StudentThesisFilter = 'ALL' | 'NEEDS_ACTION' | 'IN_REVIEW' | 'COMPLETED'
</script>

<script setup lang="ts">
defineProps<{
  modelValue: StudentThesisFilter
  search: string
  stats: { needsAction: number; inReview: number; completed: number }
}>()

const emit = defineEmits<{
  'update:modelValue': [value: StudentThesisFilter]
  'update:search': [value: string]
}>()

const filters: Array<{ key: StudentThesisFilter; label: string; stat?: keyof typeof statNames }> = [
  { key: 'ALL', label: '全部论文' },
  { key: 'NEEDS_ACTION', label: '待我处理', stat: 'needsAction' },
  { key: 'IN_REVIEW', label: '送审中', stat: 'inReview' },
  { key: 'COMPLETED', label: '已完成', stat: 'completed' },
]

const statNames = {
  needsAction: 'needs-action',
  inReview: 'in-review',
  completed: 'completed',
} as const
</script>

<template>
  <section class="workspace-filters" aria-label="论文筛选与统计">
    <div class="workspace-filters__tabs work-tabs" role="group" aria-label="按处理状态筛选">
      <button
        v-for="item in filters"
        :key="item.key"
        type="button"
        :class="{ 'is-active': modelValue === item.key }"
        :aria-pressed="modelValue === item.key"
        :data-filter="item.key"
        :data-stat="item.stat ? statNames[item.stat] : undefined"
        @click="emit('update:modelValue', item.key)"
      >
        <span>{{ item.label }}</span>
        <strong v-if="item.stat" data-tab-count>{{ stats[item.stat] }}</strong>
      </button>
    </div>
    <label class="workspace-filters__search">
      <span>搜索论文</span>
      <input
        data-search-theses
        type="search"
        :value="search"
        placeholder="题目、论文编号、批次或专业"
        @input="emit('update:search', ($event.target as HTMLInputElement).value)"
      />
    </label>
  </section>
</template>

<style scoped>
.workspace-filters {
  display: flex;
  gap: 0.75rem 1.5rem;
  align-items: end;
}

.workspace-filters__tabs {
  flex: 1;
  min-width: 0;
}

.workspace-filters__search {
  position: relative;
  flex: 0 1 18rem;
  min-width: 0;
}

.workspace-filters__search span {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

.workspace-filters__search input {
  width: 100%;
  height: var(--control-height);
  padding: 0 0.75rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text-primary);
  font-size: 0.875rem;
  transition: border-color var(--duration-fast);
}

.workspace-filters__search input::placeholder {
  color: var(--color-text-tertiary);
  opacity: 1;
}

.workspace-filters__search input:hover {
  border-color: var(--color-border-hover);
}

.workspace-filters__search input:focus-visible {
  border-color: var(--color-focus);
  outline-offset: 0;
}

@media (max-width: 760px) {
  .workspace-filters {
    align-items: stretch;
    flex-direction: column-reverse;
  }

  .workspace-filters__search {
    flex-basis: auto;
  }

  .workspace-filters__search input {
    height: 2.5rem;
  }
}
</style>
