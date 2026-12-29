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
                <span :title="row.id">{{ row.anonymousId }}</span>
                <span v-if="row.versionNo"> · V{{ row.versionNo }}</span>
                <span v-if="visibleColumns.some(c => c.id === 'discipline')" class="inline-major"> · {{row.discipline.code}} {{row.discipline.name}}</span>
              </small>
              <small v-if="row.rulesChanged" class="material-warning"><WarningFilled />规则已更新，需重检</small>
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
            <StatusTag v-else-if="column.id === 'stage'" :status="row.dispatchConfirmed ? 'PENDING_ASSIGNMENT' : row.stage" />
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
.school-table-wrap { overflow-x: auto; border-block: 1px solid #dce3e9; background: white; container-type:inline-size; }
.school-table { width: 100%; min-width:55rem; border-collapse:collapse; font-size:.875rem; }
.school-table th { padding: 0.75rem; border-bottom: 1px solid #d8e0e6; background: #f4f6f8; color: #596773; text-align: left; }
.school-table td { border-bottom:1px solid #e7ebee; color:#40505c; vertical-align:middle; padding:.9rem .65rem; line-height:1.55; overflow-wrap:anywhere; }
.school-table tr:last-child td { border-bottom: 0; }
.school-table strong, .school-table small, .school-table code, .school-table td > span:not(.source-label) { display: block; }
.school-table strong { max-width:25rem; color:#192d43; line-height:1.45; font-weight:550; }
.school-table small, .school-table time { font-family:var(--font-data); margin-top:.18rem; font-size:.775rem; color:#5e7187; }
.school-table code { font-size:.8rem; color:#1b4f8a; font-family: var(--font-data); font-weight: 700; }
.source-label { display: inline-flex; padding: 0.2rem 0.45rem; border: 1px solid #cbd8e3; border-radius: 999px; background: #eef4f9; white-space: nowrap; }
.responsibility { color:#53636f;font-size:.7rem;white-space:nowrap; }
.view-action { border: 0; background: transparent; color: #1b4f8a; cursor: pointer; transition: transform .15s; }
.view-action:hover { transform: scale(1.04); }
.view-action:active { transform: scale(.97); }
.table-columns-enter-active, .table-columns-leave-active, .table-columns-move { transition: opacity .18s, transform .18s; }
.table-columns-enter-from, .table-columns-leave-to { opacity: 0; }
.table-controls { display:flex; flex-wrap:wrap; gap:.5rem 1rem; align-items:center; }
.school-table th { font-size:.8125rem; font-weight:500; white-space:nowrap; }
.school-table td:first-child,.school-table th:first-child { padding-left:1rem; }
.school-table td > span.outcome,.view-action { display:inline-flex; align-items:center; gap:.3rem; white-space:nowrap; }
.outcome svg,.view-action svg { width:1rem; height:1rem; }
.outcome svg { color:#187254; }
.outcome.warn,.outcome.warn svg { color:#9b5008; }
.school-table td small.material-warning {display:flex;align-items:center;flex-wrap:wrap;gap:.15rem .4rem;color:#934806}
.material-warning svg {width:.9rem;height:.9rem}
.title-warning { display:inline-flex; align-items:center; gap:.25rem; margin-right:.4rem; padding:.2rem .4rem; font-size:.8rem; color:#934806; background:var(--color-billing-frozen-soft); border-radius:var(--radius-sm); cursor:pointer; vertical-align:middle; }
.title-warning svg { width:1rem; height:1rem; }
.title-warning:hover, .title-warning:focus-visible { text-decoration:underline; text-underline-offset:.2em; }
.title-dialog { margin:auto; width:min(28rem, calc(100% - 2rem)); max-height:85dvh; overflow:auto; padding:0; border:0; border-radius:var(--radius-md); color:var(--color-text-primary); background:var(--color-bg); }
.title-dialog::backdrop { background:rgb(15 23 42 / 42%); }
.title-dialog > div { padding:1.25rem; font-size:.9rem; line-height:1.6; }
.title-dialog h2 { font-size:var(--text-h2); font-weight:600; }
.title-dialog dl { margin:1rem 0; }
.title-dialog dt { color:var(--color-blind-rail); font-size:var(--text-body-sm); }
.title-dialog dd { font-weight:550; overflow-wrap:anywhere; }
.title-dialog footer { margin-top:1.25rem; justify-content:flex-end; }
.title-dialog button { min-height:2.35rem; padding:0 .85rem; border-radius:var(--radius-sm); }
.school-table td > span.pending,.school-table td > span.ready { display:inline-block; font-size:.8rem; border-radius:.3rem; padding:.18rem .5rem; white-space:nowrap; background:#e6effb; color:var(--color-primary); }
.school-table td > span.ready { color:#187254; background:#e5f3ee; }
.school-table tbody tr { cursor:pointer; }
.school-table tbody tr:is(:hover,:focus-within,[aria-current]) { background:#f0f6fd; }
.school-table tr[aria-current] td:first-child { box-shadow:inset 3px 0 var(--color-primary); }
.school-table [data-column-cell="thesis"] { width:26%; font-size:.95rem; }
.school-table [data-column-cell="student"] { white-space:nowrap; }
.school-table [data-column-cell="actions"],.school-table [data-column-header="actions"] { text-align:center; }
.view-action { padding:.38rem .5rem; border-radius:.35rem; justify-content:center; font-weight:550; }
.school-table tr:is(:hover,:focus-within,[aria-current]) .view-action { background:var(--color-primary); color:white; }
.inline-major { display:none; }
.school-table td time { white-space:nowrap; }
.school-table td[data-column-cell="discipline"] { min-width:9rem; }
@container (max-width:74rem) {
  .school-table [data-column-header="discipline"],.school-table td[data-column-cell="discipline"] { display:none; }
  .inline-major { display:inline; }
  .school-table [data-column-cell="thesis"] { width:30%; }
}
@media (max-width: 930px) {
  .title-warning { min-height:2.25rem; }
  .school-table, .school-table tbody { display: block; min-width: 0; }
  .school-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .school-table tr { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap:.3rem; padding:.8rem .75rem; }
  .school-table tr + tr { border-top: 1px solid #d8e0e6; }
  .school-table [data-column-cell="thesis"] { width:auto; }
  .school-table td,.school-table td:first-child { border: 0; padding: 0; min-width: 0; overflow-wrap: anywhere; }
  .school-table tr[aria-current] td:first-child { box-shadow:none; }
  .school-table tr[aria-current] { box-shadow:inset 3px 0 var(--color-primary); }
  .school-table strong { font-size: .875rem; max-width: none; }
  [data-column-cell="thesis"] { order: -2; grid-column: 1 / -1; }
  [data-column-cell="student"] { order: -1; grid-column: 1 / 3; }
  [data-column-cell="actions"] { grid-area: 2 / 3; }
  [data-column-cell="discipline"], [data-column-cell="updated"] { grid-column: 1 / -1; }

  .school-table small { margin-top: .15rem; }
  .school-table td[data-column-cell="thesis"] small:not(.material-warning) { display:block; }

  .school-table td[data-column-cell="student"] small,.school-table td time small { display:inline; margin-left:.45rem; }
  .school-table [data-column-cell="batch"] { grid-column:1/-1; }
  .school-table [data-column-cell="check"] { grid-column:1/3; }
  .school-table td[data-column-cell="actions"] button { min-width:3rem; }
  .school-table td[data-column-cell="student"] { white-space:normal; }
  .school-table td[data-column-cell="actions"] { justify-self:end; }
  .school-table td[data-column-cell="updated"] time { font-size:.76rem; }
  .view-action { min-width: 3.8rem; min-height: 2.75rem; font-weight: 650; background: #edf3f9; border-radius: .35rem; }
}
@media (prefers-reduced-motion: reduce) { .table-columns-enter-active, .table-columns-leave-active, .table-columns-move { transition: none; } }
</style>
