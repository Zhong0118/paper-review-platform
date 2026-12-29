<script setup lang="ts">
import type { DispatchQueueItem } from '@/api/dispatch'
import { beijingTime, deadlineLabel } from '@/api/taskTiming'
import StatusTag from '@/components/app/StatusTag.vue'
import type { ColumnSpec } from '@/composables/useColumnPreferences'

type Row = DispatchQueueItem & { assignable: boolean; replacement?: DispatchQueueItem['reassignable_task'] }
const props = defineProps<{ columns: ColumnSpec[]; rows: Row[]; selected: string; submitted: boolean; searching: boolean }>()
defineEmits<{ select: [id: string]; clear: []; extension: [taskId: string] }>()

function status(row: Row) {
  if (props.submitted) return { status: 'SUBMITTED', label: '已提交' }
  if (row.matching?.waiting) return { status: 'WAITING', label: '等待推送' }
  if (row.assignable) return row.needs_reassignment
    ? { status: 'NEEDS_REASSIGNMENT', label: '待重新派单' }
    : { status: 'PENDING_ASSIGNMENT', label: '首次待派' }
  const tasks = row.tasks ?? []
  if (tasks.some(task => task.status === 'INVITED')) return { status: 'PENDING_ACCEPTANCE', label: '邀请中' }
  if (tasks.some(task => task.status === 'IN_REVIEW')) return { status: 'IN_REVIEW', label: '评阅中' }
  return tasks.some(task => task.status === 'SUBMITTED')
    ? { status: 'SUBMITTED', label: '已提交' }
    : { status: 'UNAVAILABLE', label: '暂无可用操作' }
}
function overdue(row: Row) {
  return !props.submitted && !!row.tasks?.some(task => task.deadline?.overdue)
}
</script>

<template>
  <div v-if="rows.length" class="papers" :class="{ limited: selected }">
    <table aria-label="派单论文">
      <thead><tr><th v-for="column in columns" :key="column.id" scope="col" :data-column-header="column.id">{{ column.label }}</th></tr></thead>
      <tbody>
        <tr v-for="row in rows" :key="row.thesis_id" :aria-current="selected === row.thesis_id"
          :data-submitted-task="submitted ? row.thesis_id : undefined">
          <td v-for="column in columns" :key="column.id" :data-column-cell="column.id" :data-label="column.label">
            <template v-if="column.id === 'thesis'">{{ row.title }} <small :title="row.thesis_id">{{ row.thesis_id.slice(0, 8) }}</small></template>
            <template v-else-if="column.id === 'student'">{{ row.student_name }}</template>
            <template v-else-if="column.id === 'discipline'">{{ row.discipline_code }}</template>
            <!-- 期限列隐藏后，逾期仍须看得见 -->
            <StatusTag v-else-if="column.id === 'status'" v-bind="status(row)"
              :overdue="overdue(row) && !columns.some(c => c.id === 'deadline')" />
            <span v-else-if="column.id === 'deadline'" :class="{ late: overdue(row) }">
              <template v-if="row.matching?.waiting && row.matching.ready_at">
                {{ beijingTime(row.matching.ready_at) }} 起可匹配（北京时间）
              </template>
              <template v-else>{{ row.tasks?.map(task => deadlineLabel(task.status, task.deadline)).filter(Boolean).join(' · ') || '—' }}</template>
            </span>
            <template v-else-if="column.id === 'actions'">
              <button v-if="row.pending_extension && row.reassignable_task" type="button" data-review-extension
                @click="$emit('extension', row.reassignable_task.id)">审批延期</button>
              <button v-if="row.assignable || row.replacement" type="button" :data-thesis-id="row.thesis_id"
                :aria-pressed="row.thesis_id === selected" @click="$emit('select', row.thesis_id)">
                {{ row.assignable ? (row.needs_reassignment ? '重新派单' : '匹配专家') : '改派' }}
              </button>
              <span v-else-if="!row.pending_extension">—</span>
            </template>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <p v-else class="work-empty" role="status">
    <template v-if="searching">未找到相关论文 <button type="button" @click="$emit('clear')">清除筛选</button></template>
    <template v-else>{{ submitted ? '当前范围暂无已提交任务' : '当前范围暂无论文' }}</template>
  </p>
</template>

<style scoped>
.papers { overflow:auto; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); scroll-padding-top:2.5rem; }
.limited { max-height:clamp(11rem,24vh,20rem); }
table { width:100%; border-collapse:separate; border-spacing:0; color:var(--color-text-body); font-size:.875rem; font-variant-numeric:tabular-nums; line-height:1.5; text-align:left; }
th,td { padding:.625rem 1rem; overflow-wrap:anywhere; }
th { position:sticky; top:0; background:var(--color-surface-header); color:var(--color-text-secondary); font-size:.8125rem; font-weight:500; white-space:nowrap; }
td { border-top:1px solid var(--color-border-subtle); transition:background-color var(--duration-fast); }
td[data-column-cell=thesis] { width:35%; color:var(--color-text-strong); font-weight:600; }
td small { color:var(--color-text-secondary); font:400 .75rem var(--font-data); white-space:nowrap; }
td:is([data-column-cell=student],[data-column-cell=status],[data-column-cell=actions]) { white-space:nowrap; }
:is(th[data-column-header=actions],td[data-column-cell=actions]) { text-align:right; }
tr:hover td { background:var(--color-surface-hover); }
tr[aria-current=true] td { background:var(--color-surface-selected); }
tr[aria-current=true] td:first-child { box-shadow:inset 2px 0 var(--color-primary); }
button { min-height:1.75rem; border-radius:var(--radius-xs); color:var(--color-primary); font-weight:550; cursor:pointer; }
button:hover { color:var(--color-primary-active); text-decoration:underline; text-underline-offset:.25em; }
.late { color:var(--color-warning); }
[data-review-extension] { margin-right:.875rem; }
.work-empty { border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); }

/* 窄屏逐条：题名与状态同在首行，字段依次向下，操作收在末行右侧 */
@media(max-width:900px) {
  .papers { scroll-padding-top:0; }
  .limited { max-height:none; }
  table,tbody { display:block; }
  thead { display:none; }
  tr { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:.125rem .75rem; padding:.875rem .75rem; }
  tr + tr { border-top:1px solid var(--color-border); }
  tr[aria-current=true] { background:var(--color-surface-selected); box-shadow:inset 2px 0 var(--color-primary); }
  td { grid-column:1; min-width:0; padding:0; border:0; }
  tr[aria-current=true] td:first-child { box-shadow:none; }
  tr:is(:hover,[aria-current=true]) td { background:none; }
  td[data-column-cell=thesis] { grid-area:1/1; width:auto; margin-bottom:.25rem; }
  td[data-column-cell=status] { grid-area:1/2; align-self:start; }
  tr td:is([data-column-cell=student],[data-column-cell=discipline],[data-column-cell=deadline]) { position:relative; padding-left:4.5rem; }
  td:is([data-column-cell=student],[data-column-cell=discipline],[data-column-cell=deadline])::before {
    content:attr(data-label); position:absolute; left:0; color:var(--color-text-secondary); font-size:.8125rem;
  }
  /* 操作占用状态下方的字段区，隐藏字段后仍为按钮留足空间 */
  td[data-column-cell=actions] { display:grid; grid-area:2/2/span 3; align-self:end; justify-items:end; }
  button { min-height:2.5rem; padding-inline:.25rem; }
  [data-review-extension] { margin:0; }
}
</style>
