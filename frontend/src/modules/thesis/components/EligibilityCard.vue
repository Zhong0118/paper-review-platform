<script setup lang="ts">
import { CircleCheck, InfoFilled } from '@element-plus/icons-vue'

defineProps<{
  eligible: boolean
  reason: string
  hint?: string
  batchName: string
  deadline: string
}>()
</script>

<template>
  <article class="eligibility" :data-eligible="eligible">
    <component :is="eligible ? CircleCheck : InfoFilled" aria-hidden="true" />
    <div>
      <h2>{{ eligible ? '已取得本批次提交资格' : reason }}</h2>
      <p v-if="hint">{{ hint }}</p>
      <p v-else-if="!eligible && !batchName">请联系学校审核员，核对学号并分配送审批次。</p>
      <p v-else-if="!eligible">已有论文可在下方记录中查看，能否继续编辑以论文状态为准。</p>
    </div>
    <p v-if="batchName" class="batch">
      {{ batchName }}<span v-if="deadline"> · 截止 {{ deadline }}</span>
    </p>
    <slot />
  </article>
</template>

<style scoped>
.eligibility {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 0.75rem;
  padding: 0.75rem 1rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
}

.eligibility svg {
  width: 1.25rem;
  height: 1.25rem;
  flex: none;
  color: var(--color-info);
}

.eligibility[data-eligible='true'] svg {
  color: var(--color-success);
}

.eligibility div {
  flex: 1 1 14rem;
  min-width: 0;
}

.eligibility h2 {
  margin: 0;
  color: var(--color-text-strong);
  font-size: 0.9375rem;
  font-weight: 600;
  line-height: 1.5;
}

.eligibility p {
  margin: 0.125rem 0 0;
  color: var(--color-text-secondary);
  font-size: 0.875rem;
  line-height: 1.6;
}

.eligibility .batch {
  margin: 0;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
</style>
