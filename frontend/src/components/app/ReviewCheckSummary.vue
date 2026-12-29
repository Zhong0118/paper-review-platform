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
      <p v-for="code in summary.codes" :key="code">{{ labels[code] ?? '受控词表提示' }}：{{ summary.counts[code] }}处</p>
      <details><summary>检查规则与确认时间</summary><small>{{ summary.rule_version }} · {{ beijingTime(summary.confirmed_at) }}（北京时间）</small></details>
    </template>
  </div>
</template>
<style scoped>.check-summary { margin-top: .75rem; padding: .75rem; background: #f4f7fa; font-size: .8rem; } p { margin: .3rem 0; } summary { cursor: pointer; } small { overflow-wrap: anywhere; color: #53636f; }</style>
