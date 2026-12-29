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
            <span v-if="row.correction_state === 'IN_PROGRESS'">更正处理中</span>
          </template>
          <template v-else-if="column.id === 'actions'">
            <strong v-if="row.correction_state === 'AWAITING_SCHOOL'">待确认更正</strong>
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
table {
  width: 100%;
  font-size: 0.9rem;
  color: #344960;
  table-layout: fixed;
}
th,
td {
  padding: 1rem 0.7rem;
  border-bottom: 1px solid #dce4ee;
  overflow-wrap: anywhere;
  text-align: left;
}
th {
  padding-block: 0.75rem;
  color: #506278;
  font-size: 0.8125rem;
  font-weight: 500;
  background: #f4f7fa;
}
th[data-column-header='tasks'] {
  width: 29%;
}
th[data-column-header='student'] {
  width: 11%;
}
th[data-column-header='stage'],
th[data-column-header='actions'] {
  width: 14%;
}
[data-column-cell='thesis'] {
  font-size: 0.95rem;
  font-weight: 550;
  color: #192d43;
}
[data-column-cell='thesis'] small {
  margin-top: 0.3rem;
  font-weight: 400;
}
[data-column-cell='tasks'] {
  font-size: 0.85rem;
}
small {
  display: block;
  color: #607287;
  font-size: 0.78rem;
}
strong,
.late {
  color: #9b5008;
}
[data-column-cell='tasks'] div + div {
  margin-top: 0.5rem;
}
[data-column-cell='actions'] strong {
  display: block;
  font-size: .85rem;
}
a {
  color: var(--color-primary);
  font-weight: 550;
}
a:hover {
  text-decoration: underline;
}
tr:hover {
  background: #f4f8fc;
}
@media (max-width: 820px) {
  table,
  tbody {
    display: block;
  }
  thead {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
    overflow: hidden;
  }
  tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.6rem;
    padding: 1rem 0;
    border-bottom: 1px solid #dce4ee;
  }
  td {
    padding: 0;
    border: 0;
  }
  [data-column-cell='thesis'] {
    grid-column: 1/-1;
    order: -1;
  }
  [data-column-cell='tasks'] {
    grid-column: 1;
  }
  [data-column-cell='actions'] {
    grid-column: 2;
    text-align: right;
  }
  a {
    display: inline-block;
    padding: 0.5rem;
  }
}
</style>
