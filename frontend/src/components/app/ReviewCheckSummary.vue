<script setup lang="ts">
import { checkLabels as labels } from '@/modules/review/checkLabels'
import { beijingTime } from '@/api/taskTiming'
import type { CheckSummary } from '@/api/reviewChecks'
defineProps<{ summary?: CheckSummary | null; label?: string }>()
</script>
<template>
  <div class="check-summary">
    <p v-if="!summary">{{ label || '评语规则检查' }}：历史结果未检测。</p>
    <template v-else>
      <p>{{ label || '评语规则检查' }}：{{ summary.codes.length ? '提示已由专家确认' : '本轮规则未命中提示' }}，不代表质量认证。</p>
      <p v-for="code in summary.codes" :key="code">{{ labels[code] ?? '受控词表提示' }}：<b>{{ summary.counts[code] }} 处</b></p>
      <details><summary>检查规则与确认时间</summary><small>{{ summary.rule_version }} · {{ beijingTime(summary.confirmed_at) }}（北京时间）</small></details>
    </template>
  </div>
</template>
<style scoped>
.check-summary {
  display: grid;
  gap: .375rem;
  margin-top: .75rem;
  padding: .75rem .875rem;
  border-radius: var(--radius-sm);
  background: var(--color-fill);
  color: var(--color-text-body);
  font-size: .8125rem;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
p { margin: 0; }
b {
  display: inline-block;
  padding: 0 .4rem;
  border: 1px solid var(--color-status-warning-border);
  border-radius: var(--radius-xs);
  background: var(--color-status-warning-bg);
  color: var(--color-status-warning-fg);
  font-size: .75rem;
  font-weight: 550;
  font-variant-numeric: tabular-nums;
  line-height: 1.25rem;
}
summary { color: var(--color-primary); cursor: pointer; }
summary:hover { text-decoration: underline; text-underline-offset: .25em; }
small { color: var(--color-text-secondary); font-size: .75rem; font-variant-numeric: tabular-nums; }
</style>
