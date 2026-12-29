<script setup lang="ts">
import type { StudentThesisDetail } from '@/demo/types'

import ThesisStageRail from './ThesisStageRail.vue'

defineProps<{ thesis: StudentThesisDetail; compact?: boolean }>()

const stageLabels = {
  MATERIALS: '材料准备',
  SCHOOL_REVIEW: '学校审核',
  EXPERT_REVIEW: '送审评阅',
  RESULT_PROCESSING: '结果处理',
  COMPLETED: '已完成',
  TERMINATED: '流程已终止',
} as const
</script>

<template>
  <section
    class="student-progress"
    :data-selected-thesis="thesis.id"
    aria-labelledby="student-progress-title"
  >
    <header :class="{ 'sr-only': compact }">
      <div>
        <span>当前论文 · {{ thesis.anonymousId }}</span>
        <h2 id="student-progress-title">{{ thesis.title || '未命名论文' }}</h2>
      </div>
      <strong>{{ thesis.publication?.correctionPending ? '更正处理中' : stageLabels[thesis.studentVisibleStage] }}</strong>
    </header>
    <p v-if="thesis.stage === 'DRAFT' && thesis.publicReason" class="draft-feedback">
      {{ thesis.publicReason }}
    </p>
    <ThesisStageRail
      v-if="thesis.studentVisibleStage !== 'TERMINATED'"
      :current="thesis.studentVisibleStage"
      :published="!!thesis.publication"
    />
    <p v-else class="student-progress__terminated">
      {{ thesis.publicReason || '流程已终止，请联系学校了解公开原因。' }}
    </p>
  </section>
</template>

<style scoped>
.student-progress {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.75rem;
}

.draft-feedback {
  margin: 0;
  padding: 0.75rem 1rem;
  border: 1px solid var(--color-status-warning-border);
  border-radius: var(--radius-md);
  background: var(--color-status-warning-bg);
  color: var(--color-text-strong);
  font-size: 0.875rem;
  line-height: 1.65;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.student-progress > header {
  display: flex;
  gap: 1rem;
  align-items: end;
  justify-content: space-between;
}

.student-progress header span {
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
}

.student-progress h2 {
  margin: 0.125rem 0 0;
  color: var(--color-text-strong);
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.student-progress header strong {
  flex-shrink: 0;
  color: var(--color-primary-active);
  font-size: 0.8125rem;
  font-weight: 550;
}

.student-progress__terminated {
  margin: 0;
  padding: 0.75rem 1rem;
  border: 1px solid var(--color-status-danger-border);
  border-radius: var(--radius-md);
  background: var(--color-status-danger-bg);
  color: var(--color-status-danger-fg);
  font-size: 0.875rem;
  line-height: 1.65;
  overflow-wrap: anywhere;
}

@media (max-width: 640px) {
  .student-progress > header {
    align-items: start;
    flex-direction: column;
    gap: 0.25rem;
  }
}
</style>
