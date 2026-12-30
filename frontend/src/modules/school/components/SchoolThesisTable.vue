<script setup lang="ts">
import { nextTick, ref, shallowRef, watch } from 'vue'
import { ArrowRight, CircleCheck, WarningFilled } from '@element-plus/icons-vue'
import { actionGroup, needsReview } from '../preparation'
import ColumnPreferences from '@/components/app/ColumnPreferences.vue'
import { useColumnPreferences, type ColumnIdentity } from '@/composables/useColumnPreferences'
import StatusTag from '@/components/app/StatusTag.vue'
import type { SchoolRow } from '@/api/adapters'
import type { SubmissionSource } from '@/demo/types'

const props = defineProps<{ rows: SchoolRow[]; live?: boolean; current?: string; ascending?: boolean; preferenceIdentity?: ColumnIdentity | null }>()
const preferences = useColumnPreferences('school-theses', 1, () => [
  { id: 'thesis', label: '论文题名', required: true, defaultVisible: true },
  { id: 'student', label: '学生 / 学号', required: false, defaultVisible: true },
  { id: 'discipline', label: '专业', required: false, defaultVisible: true },
  ...(props.live ? [
    { id: 'batch', label: '送审批次', required: false, defaultVisible: true },
    { id: 'check', label: '最近自动检测', required: false, defaultVisible: true },
  ] : []),
  { id: 'source', label: '来源', required: false, defaultVisible: !props.live },
  { id: 'stage', label: '办理状态', required: false, defaultVisible: true },
  { id: 'responsibility', label: '处理责任', required: false, defaultVisible: !props.live },
  { id: 'updated', label: '更新时间', required: false, defaultVisible: true },
  ...(props.live || props.preferenceIdentity ? [{ id: 'actions', label: '操作', required: true, defaultVisible: true }] : []),
], () => props.preferenceIdentity ?? null)
const { visibleColumns } = preferences
const emit = defineEmits<{ select: [id: string]; sort: [] }>()

const titleDialog = ref<HTMLDialogElement>()
const warning = shallowRef<SchoolRow>()
function titleHint(row: SchoolRow) {
  return row.titleUnchecked ? '题名未能核对' : '题名待核对'
}
function showTitle(row: SchoolRow) {
  warning.value = row
  nextTick(() => titleDialog.value?.showModal())
}
function closeTitle() {
  titleDialog.value?.close()
  warning.value = undefined
}
function inspectTitle(id: string) {
  closeTitle()
  emit('select', id)
}
watch(() => props.rows, closeTitle)

const checkLabels: Record<string, string> = { PASS:'未发现阻断项', FAIL:'发现阻断项', REVIEW_REQUIRED:'需复核' }
function action(row: SchoolRow) {
  return actionGroup(row) === 'review' ? '核验' : actionGroup(row) === 'dispatch' ? '核对送出' : '查看'
}
const sourceLabels: Record<SubmissionSource, string> = {
  STUDENT: '学生自提',
  SCHOOL_MANUAL: '学校代传',
  SCHOOL_BATCH: '批量导入',
}

function responsibilityLabel(row: SchoolRow) {
  if (row.dispatchConfirmed) return '平台派单'
  if (row.stage === 'DRAFT' && row.submissionSource === 'STUDENT') return '学生提交'
  if (row.stage === 'PREPARING') return '学校核验'
  if (row.stage === 'READY_FOR_DISPATCH') return '学校送出'
  if (row.stage === 'UNDER_REVIEW') return '平台跟进'
  if (row.stage === 'RESULT_PROCESSING') return '学校发布'
  if (row.stage === 'COMPLETED') return '已发布'
  if (row.stage === 'TERMINATED') return '无需办理'
  if (row.submissionSource !== 'STUDENT') return '学校可继续处理'
  return '按当前流程处理'
}
</script>

<template>
  <div v-if="live || preferenceIdentity" class="table-controls">
    <slot name="filters" />
    <ColumnPreferences v-if="preferenceIdentity" :preferences="preferences" label="学校论文" />
  </div>
  <div class="school-table-wrap">
    <table class="school-table">
      <thead>
        <TransitionGroup name="table-columns" tag="tr">
          <th v-for="column in visibleColumns" :key="column.id" :data-column-header="column.id"
            :aria-sort="live && column.id === 'updated' ? (ascending ? 'ascending' : 'descending') : undefined">
            <button v-if="live && column.id === 'updated'" type="button" @click="emit('sort')">{{ column.label }} {{ ascending ? '↑' : '↓' }}</button>
            <template v-else>{{ column.label }}</template>
          </th>
        </TransitionGroup>
      </thead>
      <tbody>
        <TransitionGroup name="table-columns" tag="tr" v-for="row in rows" :key="row.id" :aria-current="current === row.id ? 'true' : undefined" @click="emit('select', row.id)">
          <td v-for="column in visibleColumns" :key="column.id" :data-column-cell="column.id">
            <template v-if="column.id === 'student'"><strong>{{ row.studentName }}</strong><small>{{ row.studentId }}</small></template>
            <template v-else-if="column.id === 'thesis'">
              <strong>
                <button v-if="live && !row.rulesChanged && (row.titleNotFound || row.titleUnchecked)"
                  type="button" class="title-warning" aria-haspopup="dialog" :data-title-check="row.id"
                  :aria-label="titleHint(row) + ' · ' + row.title" @click.stop="showTitle(row)">
                  <WarningFilled aria-hidden="true" />{{ titleHint(row) }}
                </button>{{ row.title }}
              </strong>
              <small v-if="!live">{{ row.batchName || row.anonymousId }}</small>
              <small v-else>
                <span class="paper-id" :title="row.id">{{ row.anonymousId }}</span>
                <span v-if="row.versionNo"> · V{{ row.versionNo }}</span>
                <span v-if="visibleColumns.some(c => c.id === 'discipline')" class="inline-major"> · {{row.discipline.code}} {{row.discipline.name}}</span>
              </small>
              <small v-if="row.rulesChanged" class="material-warning recheck"><WarningFilled />规则已更新，需重检</small>
              <small v-else-if="row.formatIssueCount" class="material-warning">
                <WarningFilled />格式提示 {{ row.formatIssueCount }} 项
              </small>
            </template>
            <template v-else-if="column.id === 'discipline'"><code>{{ row.discipline.code }}</code><span>{{ row.discipline.name }}</span></template>
            <span v-else-if="column.id === 'batch'">{{ row.batchName }}</span>
            <template v-else-if="column.id === 'check'">
              <span v-if="row.rulesChanged">旧规则 · {{ checkLabels[row.autoConclusion ?? ''] ?? '暂无记录' }}</span>
              <span v-else class="outcome" :class="{ warn: needsReview(row) && row.autoConclusion !== 'PASS' }">
                <CircleCheck v-if="row.autoConclusion==='PASS'" /><WarningFilled v-else-if="needsReview(row)" />
                {{ checkLabels[row.autoConclusion ?? ''] ?? '暂无记录' }}
              </span>
              <small v-if="row.checkedVersionNo && row.checkedVersionNo !== row.versionNo">旧稿 V{{ row.checkedVersionNo }}</small>
            </template>
            <span v-else-if="column.id === 'source'" class="source-label">{{ sourceLabels[row.submissionSource] }}</span>
            <span v-else-if="live && column.id === 'stage' && actionGroup(row) === 'review'" class="pending">待核验</span>
            <span v-else-if="live && column.id === 'stage' && actionGroup(row) === 'dispatch'" class="ready">待送出</span>
            <StatusTag v-else-if="column.id === 'stage'" :status="row.dispatchConfirmed ? 'PENDING_ASSIGNMENT' : row.stage"
              :label="live && row.dispatchConfirmed ? '已交平台' : undefined" />
            <span v-else-if="column.id === 'responsibility'" class="responsibility">{{ responsibilityLabel(row) }}</span>
            <time v-else-if="column.id === 'updated'">{{ row.updatedAt.split(' ')[0] }}<small>{{ row.updatedAt.split(' ')[1] }}</small></time>
            <button v-else-if="column.id === 'actions'" class="view-action" type="button" :aria-label="action(row) + ' · ' + row.title" :data-view-id="row.id" @click.stop="emit('select', row.id)">{{ action(row) }}<ArrowRight /></button>
          </td>
        </TransitionGroup>
      </tbody>
    </table>
  </div>
  <dialog v-if="warning" ref="titleDialog" class="title-dialog" aria-labelledby="title-check-heading"
    aria-describedby="title-check-name title-check-note" @cancel.prevent="closeTitle" @click.self="closeTitle">
    <div>
      <h2 id="title-check-heading">核对论文题名</h2>
      <dl id="title-check-name"><dt>登记题名</dt><dd>{{ warning.title }}</dd></dl>
      <p id="title-check-note">
        <template v-if="warning.titleUnchecked">匿名稿前两页的文字或登记题名不足以自动判断，未能核对题名。请对照匿名稿人工确认。</template>
        <template v-else>在匿名稿前两页提取的文字中未找到登记题名。排版或文字提取可能影响结果，请对照匿名稿人工确认。</template>
      </p>
      <footer class="work-actions">
        <button type="button" autofocus @click="closeTitle">关闭</button>
        <button type="button" class="primary" data-open-thesis @click="inspectTitle(warning.id)">{{ actionGroup(warning) === 'review' ? '进入核验' : '查看论文' }}</button>
      </footer>
    </div>
  </dialog>
</template>

<style scoped>
.school-table-wrap { overflow-x:auto; border-block:1px solid var(--color-border); background:var(--color-bg); container-type:inline-size; }
.school-table { width:100%; min-width:55rem; border-collapse:collapse; font-size:.875rem; font-variant-numeric:tabular-nums; }
.school-table th { padding:.625rem .65rem; border-bottom:1px solid var(--color-border); background:var(--color-surface-header); color:var(--color-text-secondary); font-size:.8125rem; font-weight:500; text-align:left; white-space:nowrap; }
.school-table th button { cursor:pointer; }
.school-table th button:hover { color:var(--color-primary); }
.school-table td { padding:.75rem .65rem; border-bottom:1px solid var(--color-border-subtle); color:var(--color-text-body); vertical-align:middle; line-height:1.5; overflow-wrap:anywhere; }
.school-table td:first-child,.school-table th:first-child { padding-left:1rem; }
.school-table tr:last-child td { border-bottom:0; }
.school-table strong, .school-table small, .school-table code, .school-table td > span:not(.source-label) { display:block; }
.school-table strong { max-width:25rem; color:var(--color-text-strong); font-weight:600; line-height:1.5; }
.school-table small { margin-top:.125rem; color:var(--color-text-secondary); font-size:.8125rem; }
.school-table code, .paper-id { font-family:var(--font-data); font-size:.75rem; }
.school-table code { color:var(--color-text-secondary); }

/* 状态：待核验、待送出与 StatusTag 同形，黄色只留给需要处理的异常 */
.school-table td > span:is(.pending,.ready),.source-label { display:inline-block; padding:.0625rem .5rem; border:1px solid var(--color-status-neutral-border); border-radius:var(--radius-xs); background:var(--color-status-neutral-bg); color:var(--color-status-neutral-fg); font-size:.75rem; font-weight:550; line-height:1.25rem; white-space:nowrap; }
.school-table td > span.pending { color:var(--color-status-info-fg); background:var(--color-status-info-bg); border-color:var(--color-status-info-border); }
.school-table td > span.ready { color:var(--color-status-success-fg); background:var(--color-status-success-bg); border-color:var(--color-status-success-border); }
.responsibility { color:var(--color-text-secondary); font-size:.8125rem; white-space:nowrap; }
.school-table td > span.outcome,.view-action { display:inline-flex; align-items:center; gap:.3rem; white-space:nowrap; }
.outcome svg,.view-action svg { width:1rem; height:1rem; }
.outcome svg { color:var(--color-success); }
.outcome.warn,.outcome.warn svg { color:var(--color-warning); }
.school-table td small.material-warning { display:flex; align-items:center; flex-wrap:wrap; gap:.125rem .3rem; color:var(--color-warning); }
.school-table td small.recheck { width:fit-content; margin-top:.25rem; padding:.0625rem .5rem; border:1px solid var(--color-status-warning-border); border-radius:var(--radius-xs); background:var(--color-status-warning-bg); color:var(--color-status-warning-fg); font-size:.75rem; font-weight:550; line-height:1.25rem; }
.material-warning svg { width:.875rem; height:.875rem; }
.title-warning { position:relative; display:inline-flex; align-items:center; gap:.25rem; margin-right:.5rem; padding:0 .4rem; border:1px solid var(--color-status-warning-border); border-radius:var(--radius-xs); background:var(--color-status-warning-bg); color:var(--color-status-warning-fg); font-size:.75rem; font-weight:550; line-height:1.25rem; vertical-align:.1em; cursor:pointer; transition:border-color var(--duration-fast); }
.title-warning svg { width:.875rem; height:.875rem; }
.title-warning:hover { border-color:currentColor; text-decoration:underline; text-underline-offset:.2em; }

/* 行 */
.school-table tbody tr { cursor:pointer; transition:background-color var(--duration-fast); }
.school-table tbody tr:is(:hover,:focus-within) { background:var(--color-surface-hover); }
.school-table tbody tr[aria-current] { background:var(--color-surface-selected); }
.school-table tr[aria-current] td:first-child { box-shadow:inset 2px 0 var(--color-primary); }
.school-table [data-column-cell="thesis"] { width:28%; }
.school-table [data-column-cell="student"] { white-space:nowrap; }
.school-table td[data-column-cell="student"] strong { font-weight:400; color:var(--color-text-primary); }
.school-table td time { white-space:nowrap; }
.school-table td[data-column-cell="discipline"] { min-width:9rem; }
.school-table [data-column-cell="actions"],.school-table [data-column-header="actions"] { padding-right:1rem; text-align:right; }
.view-action { min-height:2rem; border-radius:var(--radius-sm); color:var(--color-primary); font-weight:550; cursor:pointer; }
.view-action:hover { color:var(--color-primary-active); text-decoration:underline; text-underline-offset:.25em; }
.inline-major { display:none; }
.table-controls { display:flex; flex-wrap:wrap; gap:.5rem 1rem; align-items:center; }
.table-columns-enter-active, .table-columns-leave-active, .table-columns-move { transition:opacity var(--duration-base),transform var(--duration-base); }
.table-columns-enter-from, .table-columns-leave-to { opacity:0; }

/* 题名核对 */
.title-dialog { margin:auto; width:min(28rem, calc(100% - 2rem)); max-height:85dvh; overflow:auto; padding:0; border:1px solid var(--color-border); border-radius:var(--radius-md); color:var(--color-text-body); background:var(--color-bg); box-shadow:var(--shadow-lg); }
.title-dialog::backdrop { background:var(--color-overlay); }
.title-dialog > div { padding:1.25rem 1.5rem; font-size:.875rem; line-height:1.65; }
.title-dialog h2 { color:var(--color-text-strong); font-size:var(--text-h2); font-weight:600; }
.title-dialog dl { margin:1rem 0; padding:.75rem 1rem; border:1px solid var(--color-border); border-radius:var(--radius-sm); background:var(--color-paper); }
.title-dialog dt { color:var(--color-text-secondary); font-size:.8125rem; }
.title-dialog dd { margin-top:.125rem; color:var(--color-text-strong); font-family:var(--font-display); font-size:1rem; font-weight:600; overflow-wrap:anywhere; }
.title-dialog footer { margin-top:1.25rem; justify-content:flex-end; }
.title-dialog button { min-height:var(--control-height); padding:0 .875rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); }
.title-dialog button:hover:enabled { text-decoration:none; }
.title-dialog button:not(.primary):hover { border-color:var(--color-border-hover); background:var(--color-surface-hover); }

@container (max-width:74rem) {
  .school-table [data-column-header="discipline"],.school-table td[data-column-cell="discipline"] { display:none; }
  .inline-major { display:inline; }
  .school-table [data-column-cell="thesis"] { width:32%; }
}
/* 窄屏逐条：题名与状态同在首行，字段依次向下，更新时间与操作收尾 */
@media (max-width: 930px) {
  .school-table, .school-table tbody { display:block; min-width:0; }
  .school-table thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
  .school-table tr { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:.125rem .75rem; padding:.875rem .25rem; }
  .school-table tr + tr { border-top:1px solid var(--color-border); }
  .school-table td,.school-table td:is(:first-child,[data-column-cell="actions"]) { grid-column:1/-1; min-width:0; padding:0; border:0; }
  .school-table tr[aria-current] td:first-child { box-shadow:none; }
  .school-table tr[aria-current] { box-shadow:inset 2px 0 var(--color-primary); }
  .school-table strong { max-width:none; }
  .school-table td[data-column-cell="thesis"] { grid-area:1/1; width:auto; margin-bottom:.25rem; }
  .school-table td[data-column-cell="stage"] { grid-area:1/2; align-self:start; justify-self:end; }
  .school-table td[data-column-cell="student"] { white-space:normal; }
  .school-table td[data-column-cell="student"] > *,.school-table td[data-column-cell="check"] small,.school-table td time small { display:inline; margin:0 .5rem 0 0; }
  .school-table td[data-column-cell="updated"] { order:1; grid-column:1; color:var(--color-text-secondary); font-size:.8125rem; }
  .school-table td[data-column-cell="updated"] small { margin-left:.35rem; }
  .school-table td[data-column-cell="actions"] { order:2; grid-column:2; justify-self:end; }
  .view-action { justify-content:center; min-width:4.5rem; min-height:2.5rem; padding:0 .75rem; border:1px solid var(--color-border-strong); }
  .view-action:hover { border-color:var(--color-border-hover); text-decoration:none; }
  .title-warning { display:flex; width:fit-content; margin:0 0 .375rem; }
  .title-warning::after { content:''; position:absolute; inset:-.6rem -.5rem; }
  .title-dialog button { min-height:2.5rem; }
}
@media (prefers-reduced-motion: reduce) { .table-columns-enter-active, .table-columns-leave-active, .table-columns-move { transition:none; } }
</style>
