<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  status: string
  overdue?: boolean
  label?: string
}>()

const statusLabels: Record<string, string> = {
  DRAFT: '草稿',
  SUBMITTED: '已提交',
  PREPARING: '送审准备中',
  READY_FOR_DISPATCH: '待送审',
  UNDER_REVIEW: '送审中',
  RESULT_PROCESSING: '结果处理中',
  TERMINATED: '已终止',
  REVIEW_REQUIRED: '待人工复核',
  PENDING_ASSIGNMENT: '待派单',
  NEEDS_REASSIGNMENT: '待重新派单',
  PENDING_ACCEPTANCE: '待接单',
  IN_REVIEW: '评阅中',
  COMPLETED: '已完成',
  RETURNED: '已退回',
  FAILED: '处理失败',
}

const statusTone = computed(() => {
  if (props.status === 'COMPLETED') return 'success'
  if (['RETURNED', 'FAILED', 'TERMINATED'].includes(props.status)) return 'danger'
  if (['REVIEW_REQUIRED', 'PENDING_ACCEPTANCE', 'NEEDS_REASSIGNMENT'].includes(props.status)) return 'warning'
  if (['IN_REVIEW', 'UNDER_REVIEW'].includes(props.status)) return 'primary'
  if (props.status === 'RESULT_PROCESSING') return 'processing'
  return 'neutral'
})

const displayLabel = computed(() => props.label ?? statusLabels[props.status] ?? props.status)
</script>

<template>
  <span class="status-group" :aria-label="overdue ? `${displayLabel}，已逾期` : displayLabel">
    <span class="status-tag" :class="`status-tag--${statusTone}`" :data-status="status">
      {{ displayLabel }}
    </span>
    <span v-if="overdue" class="overdue-tag" data-overdue="true">已逾期</span>
  </span>
</template>

<style scoped>
.status-group {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 0.375rem;
  align-items: center;
}

.status-tag,
.overdue-tag {
  display: inline-flex;
  align-items: center;
  padding: 0.0625rem 0.5rem;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  font-size: 0.75rem;
  font-weight: 550;
  line-height: 1.25rem;
  white-space: nowrap;
}

.status-tag--neutral {
  color: var(--color-status-neutral-fg);
  background: var(--color-status-neutral-bg);
  border-color: var(--color-status-neutral-border);
}

.status-tag--primary {
  color: var(--color-status-primary-fg);
  background: var(--color-status-primary-bg);
  border-color: var(--color-status-primary-border);
}

.status-tag--success {
  color: var(--color-status-success-fg);
  background: var(--color-status-success-bg);
  border-color: var(--color-status-success-border);
}

.status-tag--warning,
.overdue-tag {
  color: var(--color-status-warning-fg);
  background: var(--color-status-warning-bg);
  border-color: var(--color-status-warning-border);
}

.status-tag--processing {
  color: var(--color-status-processing-fg);
  background: var(--color-status-processing-bg);
  border-color: var(--color-status-processing-border);
}

.status-tag--danger {
  color: var(--color-status-danger-fg);
  background: var(--color-status-danger-bg);
  border-color: var(--color-status-danger-border);
}
</style>
