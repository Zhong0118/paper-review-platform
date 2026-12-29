<script setup lang="ts">
import type { DispatchQueueItem } from '@/api/dispatch'
import { beijingTime, deadlineLabel } from '@/api/taskTiming'

type Row = DispatchQueueItem & { assignable: boolean; replacement?: DispatchQueueItem['reassignable_task'] }
defineProps<{ rows: Row[]; selected: string; submitted: boolean; searching: boolean }>()
defineEmits<{ select: [id: string]; clear: []; extension: [taskId: string] }>()

function status(row: Row) {
  if (row.matching?.waiting) return '等待推送'
  if (row.assignable) return row.needs_reassignment ? '待重新派单' : '首次待派'
  const tasks = row.tasks ?? []
  if (tasks.some(task => task.status === 'INVITED')) return '邀请中'
  if (tasks.some(task => task.status === 'IN_REVIEW')) return '评阅中'
  return tasks.some(task => task.status === 'SUBMITTED') ? '已提交' : '暂无可用操作'
}
</script>

<template>
  <div v-if="rows.length" class="papers" :class="{ limited: selected }">
    <table aria-label="派单论文">
      <thead><tr><th>论文题名</th><th>学生</th><th>学科代码</th><th>任务状态</th><th v-if="!submitted">任务期限</th><th v-if="!submitted">操作</th></tr></thead>
      <tbody>
        <tr v-for="row in rows" :key="row.thesis_id" :aria-current="selected === row.thesis_id"
          :data-submitted-task="submitted ? row.thesis_id : undefined">
          <td>{{ row.title }} <small :title="row.thesis_id">{{ row.thesis_id.slice(0, 8) }}</small></td>
          <td>{{ row.student_name }}</td><td>{{ row.discipline_code }}</td>
          <td><span class="work-badge" :class="{ pending: row.assignable }">{{ submitted ? '已提交' : status(row) }}</span></td>
          <td v-if="!submitted" :class="{ late: row.tasks?.some(task => task.deadline?.overdue) }">
            <template v-if="row.matching?.waiting && row.matching.ready_at">
              {{ beijingTime(row.matching.ready_at) }} 起可匹配（北京时间）
            </template>
            <template v-else>{{ row.tasks?.map(task => deadlineLabel(task.status, task.deadline)).filter(Boolean).join(' · ') || '—' }}</template>
          </td>
          <td v-if="!submitted" class="actions">
            <button v-if="row.pending_extension && row.reassignable_task" type="button" data-review-extension
              @click="$emit('extension', row.reassignable_task.id)">审批延期</button>
            <button v-if="row.assignable || row.replacement" type="button" :data-thesis-id="row.thesis_id"
              :aria-pressed="row.thesis_id === selected" @click="$emit('select', row.thesis_id)">
              {{ row.assignable ? (row.needs_reassignment ? '重新派单' : '匹配专家') : '改派' }}
            </button>
            <span v-else-if="!row.pending_extension">—</span>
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
.work-badge.pending {color:var(--color-primary-active);background:var(--color-primary-50)}
.papers { overflow:auto; border:1px solid #dce4ec; border-radius:.45rem; background:white; scroll-padding-top:2.6rem }
.limited { max-height:clamp(11rem,24vh,20rem) }
table { width:100%; border-collapse:separate; border-spacing:0; text-align:left; font-size:.88rem; color:#394f68 }
th,td { padding:.64rem 1rem; overflow-wrap:anywhere }
th { position:sticky; top:0; background:#f6f8fb; font-weight:500; font-size:.81rem }
td { border-top:1px solid #e4eaf0 }
td:first-child { width:35%; color:#192d43; font-weight:550 }
td small { font: .8rem var(--font-data); color:var(--color-text-secondary); white-space:nowrap }
td:last-child,th:last-child { text-align:right }
td:nth-child(4),td:last-child { white-space:nowrap }
tr:hover { background:#f8fbff }
tr[aria-current=true] { background:#edf5ff; box-shadow:inset 3px 0 var(--color-primary) }
button { color:var(--color-primary); cursor:pointer; min-height:1.9rem; font-weight:550 }
button:hover { text-decoration:underline }
.late { color:#924908 }
[data-review-extension] { margin-right:.8rem }
@media(max-width:820px) {
  .papers { scroll-padding-top:0 }
  .limited { max-height:none }
  table,tbody { display:block }
  thead { display:none }
  tr { display:grid; grid-template-columns:auto minmax(0,1fr) auto; gap:.45rem; align-items:center; padding:.75rem; border-bottom:1px solid #dce4ec }
  td { border:0; padding:0 }
  td:first-child { grid-column:1/-1; width:auto }
  td:nth-child(3)::before { content:'学科 ' }
  td:nth-child(5) { grid-column:1/3; font-size:.8rem }
  .actions { display:grid }
  .actions button { min-height:2.35rem; text-align:right }
  [data-review-extension] { margin:0 }
}
</style>
