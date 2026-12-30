<script setup lang="ts">
import ColumnPreferences from '@/components/app/ColumnPreferences.vue'
import { useColumnPreferences, type ColumnIdentity } from '@/composables/useColumnPreferences'
import { computed, nextTick, ref, watch } from 'vue'
import type { ExpertTaskItem } from '../task'
import ExtensionPanel from '@/modules/dispatch/components/ExtensionPanel.vue'

const props = defineProps<{
  rows: ExpertTaskItem[]
  showFee?: boolean
  preferenceIdentity?: ColumnIdentity | null
  columnTools?: HTMLElement
}>()

defineEmits<{
  accept: [task: ExpertTaskItem]
  extensionChanged: [taskId: string]
}>()

const statusLabels: Record<ExpertTaskItem['status'], string> = {
  INVITED: '待接受',
  IN_REVIEW: '评阅中',
  SUBMITTED: '已完成',
  REJECTED: '已拒绝',
  ACCEPT_TIMEOUT: '已超时',
  CANCELLED: '已撤销',
}

/** 列表行动作：由服务端允许动作派生（页面不自行推断）。 */
function actionFor(task: ExpertTaskItem): { kind: string; label: string; route: string } | null {
  const allowed = task.allowedActions ?? []
  if (allowed.includes('ACCEPT_TASK')) {
    return { kind: 'accept', label: '接受', route: '/expert/invitation' }
  }
  if (allowed.includes('CONTINUE_REVIEW')) {
    return { kind: 'continue', label: '继续评阅', route: '/expert/review' }
  }
  if (allowed.includes('VIEW_SUBMITTED')) {
    return { kind: 'view', label: task.correctionPending ? '填写更正' : '查看', route: '/expert/review' }
  }
  return null
}

const rows = computed(() => props.rows)
const extensionLabels = { PENDING:'延期待审', APPROVED:'延期获批', REJECTED:'延期驳回' }
const extensionId = ref('')
// The panel is inside v-for. Keep its row mounted through the write and history refresh.
const extensionPanels = ref<InstanceType<typeof ExtensionPanel>[]>([])
const extensionBusy = computed(() => extensionPanels.value.some(panel => panel.busy))
defineExpose({ extensionBusy })
function extensionAction(task: ExpertTaskItem) {
  if (task.id === extensionId.value) return '收起延期'
  if (task.status !== 'IN_REVIEW') return '延期记录'
  if (task.extensionStatus === 'REJECTED') return '重新申请'
  return task.extensionStatus ? '延期记录' : '申请延期'
}
watch(rows, items => {
  if (!items.some(task => task.id === extensionId.value && task.dueAt)) extensionId.value = ''
})
async function toggleExtension(id: string, event: Event) {
  if (extensionBusy.value) return
  const trigger = event.currentTarget as HTMLButtonElement
  extensionId.value = extensionId.value === id ? '' : id
  if (!extensionId.value) return
  await nextTick()
  const panel = trigger.closest('article')?.querySelector<HTMLElement>('[data-extension-panel]')
  panel?.focus({ preventScroll: true })
  panel?.scrollIntoView?.({ block: 'nearest' })
}
const preferences = useColumnPreferences('expert-tasks', 1, () => [
  { id: 'id', label: '匿名任务编号', required: true, defaultVisible: true },
  { id: 'status', label: '状态', required: false, defaultVisible: true },
  { id: 'title', label: '匿名题目', required: false, defaultVisible: true },
  { id: 'discipline', label: '送审方向', required: false, defaultVisible: true },
  { id: 'acceptBy', label: '接单截止', required: false, defaultVisible: true },
  { id: 'dueAt', label: '评阅截止', required: false, defaultVisible: true },
  ...(props.showFee ? [{ id: 'fee', label: '费用', required: false, defaultVisible: true }] : []),
  { id: 'actions', label: '操作', required: true, defaultVisible: true },
], () => props.preferenceIdentity ?? null)
const { visibleColumns } = preferences
const gridStyle = computed(() => props.preferenceIdentity ? {
  gridTemplateColumns: visibleColumns.value.map(c => {
    if (c.id === 'title') return 'minmax(11rem, 2.4fr)'
    if (c.id === 'actions') return 'minmax(9.5rem, 1.2fr)'
    return 'minmax(6.5rem, 1fr)'
  }).join(' '),
} : undefined)
</script>

<template>
  <Teleport v-if="preferenceIdentity" :to="columnTools ?? 'body'" :disabled="!columnTools">
    <ColumnPreferences :preferences="preferences" label="专家任务" />
  </Teleport>
  <slot />
  <div class="task-table" :class="{ 'task-table--without-fee': !showFee, 'task-table--configurable': !!preferenceIdentity }" data-expert-task-table>
    <TransitionGroup tag="header" name="table-columns" class="task-table__head" :style="gridStyle">
      <span v-for="column in visibleColumns" :key="column.id" :data-column-header="column.id">{{ column.label }}</span>
    </TransitionGroup>
    <TransitionGroup tag="article" name="table-columns"
      v-for="task in rows"
      :key="task.id"
      class="task-table__row"
      :style="gridStyle"
      :data-expert-task="task.id"
      :data-overdue="task.overdue ? 'true' : 'false'"
    >
      <span v-for="column in visibleColumns" :key="column.id" :data-column-cell="column.id" :data-label="column.label"
        :class="{ 'skip-mobile': column.id === 'acceptBy' && task.status !== 'INVITED' ||
          column.id === 'dueAt' && (task.status === 'INVITED' || !task.dueAt && task.status !== 'IN_REVIEW') }">
        <span v-if="column.id === 'status'" class="task-table__status">
          <mark :data-status="task.status">{{ statusLabels[task.status] }}</mark>
          <mark v-if="task.overdue" data-overdue-tag>{{ task.status === 'INVITED' ? '接单已逾期' : '评阅已逾期' }}</mark>
          <mark v-if="task.status === 'IN_REVIEW' && task.extensionStatus" :data-extension="task.extensionStatus">
            {{ extensionLabels[task.extensionStatus] }}
          </mark>
          <mark v-if="task.correctionPending" data-correction-tag>
            需要更正
          </mark>
        </span>
        <code v-else-if="column.id === 'id'">{{ task.anonymousId }}</code>
        <strong v-else-if="column.id === 'title'">{{ task.anonymousTitle }}</strong>
        <span v-else-if="column.id === 'discipline'">{{ task.discipline?.name ?? '—' }}</span>
        <time v-else-if="column.id === 'acceptBy'" :class="{ late: task.overdue && task.status === 'INVITED' }">{{ task.status === 'INVITED' ? task.acceptBy || '未配置' : '—' }}</time>
        <time v-else-if="column.id === 'dueAt'" :class="{ late: task.overdue && task.status === 'IN_REVIEW' }">{{ task.status === 'INVITED' ? '—' : task.dueAt || (task.status === 'IN_REVIEW' ? '未配置' : '—') }}</time>
        <b v-else-if="column.id === 'fee'">{{ task.fee == null ? '—' : '¥ ' + task.fee.toFixed(2) }}</b>
        <span v-else-if="column.id === 'actions'" class="task-table__action">
          <button
            v-if="actionFor(task)?.kind === 'accept'"
            type="button"
            data-action="accept-task"
            @click="$emit('accept', task)"
          >
            {{ actionFor(task)?.label }}
          </button>
          <RouterLink
            v-else-if="actionFor(task)"
            :inert="extensionBusy"
            :to="{ path: actionFor(task)!.route, query: { task_id: task.id } }"
            :data-action="
              actionFor(task)!.kind === 'continue' ? 'continue-review' : 'view-submitted'
            "
          >
            {{ actionFor(task)?.label }}
          </RouterLink>
          <span v-else class="task-table__none">—</span>
          <RouterLink v-if="!showFee && task.allowedActions?.includes('REJECT_TASK')" data-action="view-invitation"
            :to="{ path: '/expert/invitation', query: { task_id: task.id } }">查看或拒绝</RouterLink>
          <button v-if="!showFee && task.dueAt" type="button" data-action="extensions" :disabled="extensionBusy"
            :aria-expanded="extensionId === task.id" @click="toggleExtension(task.id, $event)">
            {{ extensionAction(task) }}
          </button>
        </span>
      </span>
      <ExtensionPanel v-if="!showFee && task.dueAt && extensionId === task.id" :key="'extension-' + task.id" ref="extensionPanels"
        class="task-extension" :task-id="task.id" :task-title="task.anonymousTitle" :due="task.dueAt"
        :due-iso="task.dueIso" :extension-status="task.extensionStatus" :can-request="task.status === 'IN_REVIEW'"
        @changed="$emit('extensionChanged', task.id)" />
    </TransitionGroup>
    <p v-if="rows.length === 0" class="task-table__empty" role="status"><slot name="empty">当前分组暂无任务。</slot></p>
  </div>
</template>

<style scoped>
.task-table {
  overflow-x: auto;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
}

.task-table__head,
.task-table__row {
  display: grid;
  grid-template-columns: 8.5rem 9.5rem minmax(14rem, 1fr) 9rem 9rem 9rem 6.5rem 6.5rem;
  gap: .75rem;
  align-items: center;
  min-width: 74rem;
  padding: .75rem 1rem;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
}
.task-table--without-fee :is(.task-table__head, .task-table__row) {
  grid-template-columns: 8.5rem 9.5rem minmax(14rem, 1fr) 9rem 9rem 9rem 6.5rem;
  min-width: 67rem;
}
.task-table--configurable :is(.task-table__head, .task-table__row) {
  min-width: 0;
  overflow-wrap: anywhere;
}

.task-table__head {
  padding-block: .625rem;
  background: var(--color-surface-header);
  color: var(--color-text-secondary);
  font-size: .8125rem;
  font-weight: 500;
}
.task-table__row {
  border-top: 1px solid var(--color-border-subtle);
  color: var(--color-text-body);
  font-size: .875rem;
  transition: background-color var(--duration-fast);
}
.task-table__row:hover { background: var(--color-surface-hover); }
.task-table__row strong { color: var(--color-text-strong); font-weight: 600; }
.task-table__row code {
  color: var(--color-text-strong);
  font-family: var(--font-data);
  font-size: .8125rem;
}
.task-table__row time { color: var(--color-text-secondary); font-size: .8125rem; }
.task-table__row time.late { color: var(--color-warning); font-weight: 550; }

/* 状态与 StatusTag 同 tone，标签文字承担含义 */
.task-table__status { display: flex; flex-wrap: wrap; gap: .25rem .375rem; }
.task-table__row mark {
  padding: .0625rem .5rem;
  border: 1px solid var(--color-status-neutral-border);
  border-radius: var(--radius-xs);
  background: var(--color-status-neutral-bg);
  color: var(--color-status-neutral-fg);
  font-size: .75rem;
  font-weight: 550;
  line-height: 1.25rem;
  white-space: nowrap;
}
.task-table__row mark[data-status='IN_REVIEW'] {
  border-color: var(--color-status-primary-border);
  background: var(--color-status-primary-bg);
  color: var(--color-status-primary-fg);
}
.task-table__row mark:is([data-status='SUBMITTED'], [data-extension='APPROVED']) {
  border-color: var(--color-status-success-border);
  background: var(--color-status-success-bg);
  color: var(--color-status-success-fg);
}
.task-table__row mark:is([data-status='INVITED'], [data-extension='PENDING'], [data-overdue-tag], [data-correction-tag]) {
  border-color: var(--color-status-warning-border);
  background: var(--color-status-warning-bg);
  color: var(--color-status-warning-fg);
}
.task-table__row mark[data-extension='REJECTED'] {
  border-color: var(--color-status-danger-border);
  background: var(--color-status-danger-bg);
  color: var(--color-status-danger-fg);
}

.task-table__action {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: .125rem .875rem;
}
.task-table__action :is(a, button) {
  min-height: 1.75rem;
  border-radius: var(--radius-xs);
  color: var(--color-primary);
  font-weight: 550;
  line-height: 1.75rem;
  cursor: pointer;
}
.task-table__action :is([data-action='extensions'], [data-action='view-invitation']) { font-weight: 400; }
.task-table__action :is(a, button:enabled):hover {
  color: var(--color-primary-active);
  text-decoration: underline;
  text-underline-offset: .25em;
}
.task-table__action button[aria-expanded='true'] { text-decoration: underline; text-underline-offset: .25em; }
.task-table__action :is(button:disabled, a[inert]) { color: var(--color-text-disabled); cursor: default; }
.task-table__none { color: var(--color-text-secondary); }
.task-table--configurable .task-table__action { justify-content: flex-end; }

.task-extension { grid-column: 1 / -1; min-width: 0; margin-block: .25rem; }
.task-extension.table-columns-leave-active { pointer-events: none; }

.task-table__empty {
  margin: 0;
  padding: 2.5rem 1rem;
  border-top: 1px solid var(--color-border-subtle);
  color: var(--color-text-secondary);
  font-size: .875rem;
  line-height: 1.7;
  text-align: center;
}

@media (min-width: 901px) {
  .task-table--configurable [data-column-header='actions'] { text-align: right; }
}
/* 窄屏逐条：编号与状态同在首行，题名、期限依次向下，操作在最后 */
@media (max-width: 900px) {
  .task-table .task-table__head { display: none; }
  .task-table .task-table__row {
    grid-template-columns: minmax(0, 1fr) auto !important;
    gap: .25rem .75rem;
    min-width: 0;
    padding: .875rem .75rem .5rem;
  }
  .task-table__head + .task-table__row { border-top: 0; }
  .task-table .task-table__row > * { grid-column: 1 / -1; }
  .task-table__row > [data-column-cell='id'] { grid-area: 1 / 1; }
  .task-table__row > [data-column-cell='status'] { grid-area: 1 / 2; }
  .task-table__row > [data-column-cell='title'] { grid-row: 2; margin-bottom: .25rem; }
  .task-table__status { justify-content: flex-end; }
  .task-table [data-column-cell]::before {
    content: attr(data-label);
    display: inline-block;
    min-width: 5rem;
    color: var(--color-text-secondary);
    font-size: .8125rem;
  }
  .task-table [data-column-cell='id']::before { content: '任务'; min-width: 2.25rem; }
  .task-table :is([data-column-cell='status'], [data-column-cell='title'], [data-column-cell='actions'])::before { display: none; }
  .task-table--configurable .skip-mobile { display: none; }
  .task-table .task-table__action { justify-content: flex-start; gap: 0 1.25rem; margin-top: .25rem; }
  .task-table__action :is(a, button) { min-height: 2.5rem; line-height: 2.5rem; }
}

.table-columns-enter-active, .table-columns-leave-active, .table-columns-move {
  transition: opacity var(--duration-base) var(--ease-standard), transform var(--duration-base) var(--ease-standard);
}
.table-columns-enter-from, .table-columns-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .table-columns-enter-active, .table-columns-leave-active, .table-columns-move { transition: none; }
}
</style>
