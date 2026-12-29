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
.draft-feedback {
  margin: 0;
  padding: 0.75rem 1rem;
  border-left: 3px solid var(--color-primary);
  background: var(--color-fill);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.student-progress {
  display: grid;
  gap: 0.625rem;
}

.student-progress > header {
  display: flex;
  gap: 1rem;
  align-items: end;
  justify-content: space-between;
}

.student-progress header span {
  color: var(--color-text-secondary);
  font-family: var(--font-data);
  font-size: 0.6875rem;
  letter-spacing: 0.08em;
}

.student-progress h2 {
  margin: 0.2rem 0 0;
  color: var(--color-text-primary);
  font-family: var(--font-display);
  font-size: 1rem;
}

.student-progress header strong {
  color: var(--color-primary-active);
  font-size: 0.8125rem;
}

.student-progress__terminated {
  margin: 0;
  padding: 1rem;
  border: 1px solid var(--color-danger);
  background: var(--color-bg);
  color: var(--color-danger);
}

@media (max-width: 640px) {
  .student-progress > header {
    align-items: start;
    flex-direction: column;
  }
}
</style>
