<script setup lang="ts">
import { beijingTime } from '@/api/taskTiming'
import type { StudentObjection, StudentObjectionStatus } from '@/demo/types'

defineProps<{ objection: StudentObjection }>()

const labels: Record<StudentObjectionStatus, string> = {
  SUBMITTED: '已提交',
  PROCESSING: '处理中',
  RESOLVED: '已办结',
}
</script>

<template>
  <section
    class="objection-timeline"
    :data-objection-status="objection.status"
    aria-labelledby="objection-status-title"
    tabindex="-1"
  >
    <header>
      <h2 id="objection-status-title">异议进度 <slot /></h2>
      <strong :data-tone="objection.status === 'RESOLVED' ? 'success' : objection.status === 'PROCESSING' ? 'processing' : 'neutral'">{{ labels[objection.status] }}</strong>
    </header>
    <ol>
      <li class="is-complete">
        <b>已提交</b>
        <time v-if="objection.submittedAt.includes('T')" :datetime="objection.submittedAt">{{ beijingTime(objection.submittedAt) }}（北京时间）</time>
        <time v-else>{{ objection.submittedAt }}</time>
      </li>
      <li :class="{ 'is-complete': ['PROCESSING', 'RESOLVED'].includes(objection.status) }">
        <b>处理中</b>
        <time>{{ objection.processingAt || (objection.status === 'SUBMITTED' ? '等待学校受理' : '学校已受理') }}</time>
      </li>
      <li :class="{ 'is-complete': objection.status === 'RESOLVED' }">
        <b>已办结</b>
        <time>{{ objection.resolvedAt || (objection.status === 'RESOLVED' ? '已给出答复' : '等待处理结论') }}</time>
      </li>
    </ol>
    <div class="objection-timeline__summary">
      <p><b>异议理由：</b>{{ objection.reason }}</p>
      <p><b>处理诉求：</b>{{ objection.request }}</p>
      <p v-if="objection.publicResolution" class="reply"><b>学校结论：</b>{{ objection.publicResolution }}</p>
    </div>
  </section>
</template>

<style scoped>
.objection-timeline {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text-body);
  font-size: 0.875rem;
}

.objection-timeline header {
  display: flex;
  gap: 1rem;
  align-items: center;
  justify-content: space-between;
  padding: 0.75rem 1rem;
  border-bottom: 1px solid var(--color-border);
}

.objection-timeline h2 {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: 0.5rem;
  margin: 0;
  color: var(--color-text-strong);
  font-size: 1rem;
  font-weight: 600;
}

.objection-timeline header strong {
  flex-shrink: 0;
  padding: 0.0625rem 0.5rem;
  border: 1px solid var(--color-status-neutral-border);
  border-radius: var(--radius-xs);
  background: var(--color-status-neutral-bg);
  color: var(--color-status-neutral-fg);
  font-size: 0.75rem;
  font-weight: 550;
  line-height: 1.25rem;
}

.objection-timeline [data-tone='processing'] {
  border-color: var(--color-status-processing-border);
  background: var(--color-status-processing-bg);
  color: var(--color-status-processing-fg);
}

.objection-timeline [data-tone='success'] {
  border-color: var(--color-status-success-border);
  background: var(--color-status-success-bg);
  color: var(--color-status-success-fg);
}

.objection-timeline ol {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1rem;
  margin: 0;
  padding: 1rem;
  list-style: none;
}

.objection-timeline li {
  display: grid;
  gap: 0.125rem;
  align-content: start;
  padding-top: 0.625rem;
  border-top: 2px solid var(--color-border);
  color: var(--color-text-secondary);
}

.objection-timeline li.is-complete {
  border-top-color: var(--color-primary);
  color: var(--color-text-strong);
}

.objection-timeline li b {
  font-weight: 550;
}

.objection-timeline time {
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
  font-variant-numeric: tabular-nums;
}

.objection-timeline__summary {
  display: grid;
  gap: 0.5rem;
  padding: 0.875rem 1rem;
  border-top: 1px solid var(--color-border);
}

.objection-timeline__summary p {
  max-width: 46rem;
  margin: 0;
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.objection-timeline__summary b {
  color: var(--color-text-secondary);
  font-weight: 550;
}

.objection-timeline__summary .reply {
  color: var(--color-text-strong);
}

@media (max-width: 640px) {
  .objection-timeline ol {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.625rem;
  }

  .objection-timeline li {
    padding: 0 0 0 0.75rem;
    border-top: 0;
    border-left: 2px solid var(--color-border);
  }

  .objection-timeline li.is-complete {
    border-left-color: var(--color-primary);
  }
}
</style>
