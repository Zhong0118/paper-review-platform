<script setup lang="ts">
import { computed } from 'vue'
import WorkflowSteps from '@/components/app/WorkflowSteps.vue'
import type { StudentVisibleStage } from '@/demo/types'

const props = defineProps<{ current: Exclude<StudentVisibleStage, 'TERMINATED'>; published?: boolean }>()

const steps = computed(() => [
  { key: 'MATERIALS', label: '材料准备', description: '填写信息与材料' },
  { key: 'SCHOOL_REVIEW', label: '学校审核', description: '核验材料与匿名版' },
  { key: 'EXPERT_REVIEW', label: '送审评阅', description: '等待匿名专家评阅' },
  { key: 'RESULT_PROCESSING', label: '结果处理', description: '学校核对并发布' },
  { key: 'COMPLETED', label: props.published ? '已发布' : '已完成', description: '查看评审意见' },
])
</script>

<template>
  <div :data-student-stage="current">
    <WorkflowSteps :steps="steps" :current="current" />
  </div>
</template>

<style scoped>
@media (max-width: 780px) {
  [data-student-stage] :deep(.workflow) { grid-template-columns:repeat(5,minmax(0,1fr)); }
  [data-student-stage] :deep(.workflow__step) { flex-direction:column; justify-content:center; gap:.125rem; padding:.5rem .125rem; min-height:3.75rem; font-size:.8125rem; text-align:center; }
  [data-student-stage] :deep(.workflow__step small) { display:none; }
}
@media (max-width: 420px) {
  [data-student-stage] :deep(.workflow__step) { font-size:.75rem; }
}
</style>
