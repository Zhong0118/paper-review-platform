<script setup lang="ts">
import { deadlineLabel } from '@/api/taskTiming'
import type { SchoolProgressRow } from '@/api/dispatch'
import type { ColumnSpec } from '@/composables/useColumnPreferences'
import StatusTag from '@/components/app/StatusTag.vue'
defineProps<{ columns: ColumnSpec[]; rows: SchoolProgressRow[]; batches: Map<string, string> }>()
const taskLabels: Record<string, string> = {
  INVITED: '待接受',
  IN_REVIEW: '评阅中',
  SUBMITTED: '已提交',
  REJECTED: '已拒绝',
  CANCELLED: '已取消',
}
function resultAction(row: SchoolProgressRow) {
  if (row.correction_state === 'AWAITING_SCHOOL') return '核对更正'
  if (row.stage === 'COMPLETED') return '查看已发布结果'
  return row.correction_state === 'IN_PROGRESS' ? '查看结果' : '核对并发布'
}
</script>
<template>
  <table aria-label="已送出论文">
    <thead>
      <tr>
        <th v-for="column in columns" :key="column.id" scope="col" :data-column-header="column.id">
          {{ column.label }}
        </th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="row in rows" :key="row.thesis_id" data-progress-row>
        <td v-for="column in columns" :key="column.id" :data-column-cell="column.id">
          <template v-if="column.id === 'thesis'">
            {{ row.title || '未命名论文' }}
            <small>
              <template v-if="row.review_batch">{{ batches.get(row.review_batch.id) }} · </template>
              <code>{{ row.thesis_id.slice(0, 8) }}</code>
            </small>
          </template>
          <template v-else-if="column.id === 'student'">{{ row.student_name }}</template>
          <template v-else-if="column.id === 'stage'">
            <!-- 主阶段用中性文字，并行的更正由任务列或操作列的标签提示 -->
            <span v-if="row.stage === 'COMPLETED' && row.correction_state">评审已完成</span>
            <StatusTag v-else :status="row.waiting ? 'PENDING_ASSIGNMENT' : row.stage" />
            <small v-if="row.correction_state && row.publication_no">第 {{ row.publication_no }} 版仍有效</small>
          </template>
          <template v-else-if="column.id === 'tasks'">
            <strong v-if="row.waiting && (row.needs_reassignment || row.tasks.length)">待平台重新派单</strong>
            <span v-else-if="row.waiting">待平台派单</span>
            <div v-for="task in row.tasks" :key="task.alias">
              <code>{{ task.alias }}</code> · {{ taskLabels[task.status] ?? task.status }}
              <small :class="{ late: task.deadline?.overdue }">{{
                deadlineLabel(task.status, task.deadline)
              }}</small>
            </div>
            <span v-if="row.correction_state === 'IN_PROGRESS'" class="work-badge processing">更正处理中</span>
          </template>
          <template v-else-if="column.id === 'actions'">
            <strong v-if="row.correction_state === 'AWAITING_SCHOOL'" class="work-badge attention">待确认更正</strong>
            <RouterLink
              v-if="['RESULT_PROCESSING', 'COMPLETED'].includes(row.stage)"
              :to="{ path: '/school/results', query: { thesis: row.thesis_id },
                hash: row.correction_state === 'AWAITING_SCHOOL' ? '#correction' : '' }"
            >
              {{ resultAction(row) }}
            </RouterLink>
            <RouterLink v-else :to="{ path: '/school/preparation', query: { thesis: row.thesis_id } }"
              >核对材料</RouterLink
            >
          </template>
        </td>
      </tr>
    </tbody>
  </table>
</template>
<style scoped>
table { width:100%; table-layout:fixed; border-collapse:collapse; background:var(--color-bg); color:var(--color-text-body); font-size:.875rem; font-variant-numeric:tabular-nums; }
th, td { padding:.75rem .65rem; border-bottom:1px solid var(--color-border-subtle); line-height:1.5; overflow-wrap:anywhere; text-align:left; }
tr:last-child td { border-bottom-color:var(--color-border); }
:is(th,td):first-child { padding-left:1rem; }
th { padding-block:.625rem; border-block:1px solid var(--color-border); background:var(--color-surface-header); color:var(--color-text-secondary); font-size:.8125rem; font-weight:500; }
th[data-column-header='tasks'] { width:27%; }
th[data-column-header='student'] { width:11%; }
th[data-column-header='stage'] { width:15%; }
th[data-column-header='actions'] { width:9rem; }
:is(th[data-column-header='actions'],td[data-column-cell='actions']) { padding-right:1rem; text-align:right; }
[data-column-cell='thesis'] { color:var(--color-text-strong); font-weight:600; }
[data-column-cell='thesis'] small { font-weight:400; }
small { display:block; margin-top:.125rem; color:var(--color-text-secondary); font-size:.8125rem; }
code { font-family:var(--font-data); font-size:.8125rem; }
small code { font-size:.75rem; }
[data-column-cell='tasks'] > strong, .late { color:var(--color-warning); font-weight:550; }
[data-column-cell='tasks'] div + div { margin-top:.5rem; }
.work-badge { display:inline-block; white-space:nowrap; }
[data-column-cell='tasks'] .work-badge { margin-top:.25rem; }
[data-column-cell='actions'] .work-badge { display:block; width:fit-content; margin:0 0 .25rem auto; }
a { color:var(--color-primary); font-weight:550; }
a:hover { color:var(--color-primary-active); text-decoration:underline; text-underline-offset:.25em; }
tbody tr { transition:background-color var(--duration-fast); }
tbody tr:hover { background:var(--color-surface-hover); }

/* 窄屏逐条：题名与阶段同在首行，任务与操作收尾 */
@media (max-width:900px) {
  table, tbody { display:block; }
  thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
  tr { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:.375rem .75rem; padding:.875rem .25rem; border-bottom:1px solid var(--color-border); }
  :is(td,td:first-child,td[data-column-cell='actions']) { padding:0; border:0; }
  td { grid-column:1/-1; }
  [data-column-cell='thesis'] { grid-area:1/1; }
  [data-column-cell='stage'] { grid-area:1/2; align-self:start; text-align:right; }
  [data-column-cell='tasks'] { order:1; grid-column:1; }
  [data-column-cell='actions'] { order:2; grid-column:2; align-self:end; }
  a { display:inline-flex; align-items:center; min-height:2.5rem; }
}
</style>
