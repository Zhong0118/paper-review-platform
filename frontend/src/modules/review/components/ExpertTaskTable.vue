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
  { id: 'status', label: '状态', required: false, defaultVisible: true },
  { id: 'id', label: '匿名任务编号', required: true, defaultVisible: true },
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
    if (c.id === 'title') return 'minmax(11rem, 2fr)'
    if (c.id === 'actions') return 'minmax(9.5rem, 1fr)'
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
          <mark v-if="task.overdue" class="task-table__overdue" data-overdue-tag>{{ task.status === 'INVITED' ? '接单已逾期' : '评阅已逾期' }}</mark>
          <mark v-if="task.status === 'IN_REVIEW' && task.extensionStatus" :data-extension="task.extensionStatus">
            {{ extensionLabels[task.extensionStatus] }}
          </mark>
          <mark v-if="task.correctionPending" class="task-table__correction" data-correction-tag>
            需要更正
          </mark>
        </span>
        <code v-else-if="column.id === 'id'">{{ task.anonymousId }}</code>
        <strong v-else-if="column.id === 'title'">{{ task.anonymousTitle }}</strong>
        <span v-else-if="column.id === 'discipline'">{{ task.discipline?.name ?? '—' }}</span>
        <time v-else-if="column.id === 'acceptBy'">{{ task.status === 'INVITED' ? task.acceptBy || '未配置' : '—' }}</time>
        <time v-else-if="column.id === 'dueAt'">{{ task.status === 'INVITED' ? '—' : task.dueAt || (task.status === 'IN_REVIEW' ? '未配置' : '—') }}</time>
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
  border: 1px solid #d8e0e6;
  border-radius: .45rem;
  background: #fff;
}

.task-table__head,
.task-table__row {
  display: grid;
  grid-template-columns: 9.5rem 8.5rem minmax(14rem, 1fr) 9rem 9rem 9rem 6.5rem 6.5rem;
  gap: 0.8rem;
  align-items: center;
  min-width: 74rem;
  padding: 0.75rem 1rem;
}
.task-table--without-fee .task-table__head,
.task-table--without-fee .task-table__row {
  grid-template-columns: 9.5rem 8.5rem minmax(14rem, 1fr) 9rem 9rem 9rem 6.5rem;
  min-width: 67rem;
}

.task-table__head {
  background: #f6f8fa;
  color: #687681;
  font-size: 0.65rem;
  font-weight: 650;
}

.task-table__row {
  border-top: 1px solid #e5eaee;
  color: #52626e;
  font-size: 0.7rem;
}

.task-table__row code,
.task-table__row b {
  font-family: var(--font-data);
}

.task-table__row code {
  color: #1b4f8a;
}

.task-table__row time {
  color: #7c8993;
  font-family: var(--font-data);
  font-size: 0.65rem;
}

.task-table__status {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
}

.task-table__row mark {
  padding: 0.18rem 0.4rem;
  border-radius: 0.25rem;
  background: #eef2f5;
  color: #53636f;
  font-size: 0.68rem;
  white-space: nowrap;
}

.task-table__row mark[data-status='INVITED'] {
  background: #eef5fc;
  color: #1b4f8a;
}

.task-table__row mark[data-extension='APPROVED'] { background:#e5f2e7; color:#2e6b3b; }
.task-table__row mark[data-extension='REJECTED'] { background:#fdf3df; color:#8a6114; }
.task-extension { grid-column:1/-1; min-width:0; }
.task-extension.table-columns-leave-active { pointer-events:none; }

.task-table__row mark[data-status='IN_REVIEW'] {
  background: #fdf3df;
  color: #8a6114;
}

.task-table__row mark[data-status='SUBMITTED'] {
  background: #e5f2e7;
  color: #2e6b3b;
}

.task-table__row mark[data-status='REJECTED'],
.task-table__row mark[data-status='CANCELLED'] {
  background: #f3f4f5;
  color: #7c8993;
}

.task-table__row .task-table__overdue {
  background: #fbeaea;
  color: #b03232;
}

.task-table__row .task-table__correction {
  background: #f3e8fd;
  color: #6b3fa0;
}

.task-table__action {
  display: flex;
  justify-content: flex-start;
  align-items: center;
  gap: .5rem;
  flex-wrap: wrap;
}

.task-table__action button {
  padding: 0.35rem 0.7rem;
  border: 1px solid #1b4f8a;
  border-radius: 0.3rem;
  background: #1b4f8a;
  color: #fff;
  font-weight: 650;
  cursor: pointer;
}

.task-table__action a {
  color: #1b4f8a;
  font-weight: 650;
  text-decoration: none;
}

.task-table__action button[data-action='extensions'] {
  padding:.35rem 0;
  border:0;
  color:var(--color-primary);
  background:none;
}
.task-table__action button[aria-expanded=true] { text-decoration:underline; text-underline-offset:.25rem; }

.task-table__action .task-table__none {
  color: #a8b3bc;
}

.task-table__empty {
  margin: 0;
  padding: 1rem;
  border-top: 1px solid #e5eaee;
  color: #52677f;
  font-size: .875rem;
  text-align:center;
}

.task-table--configurable :is(.task-table__head, .task-table__row) {
  min-width: 0;
  font-size: .8125rem;
  overflow-wrap: anywhere;
}
.task-table--configurable .task-table__row { font-size:.88rem; color:#344960; }
.task-table--configurable strong { color:#192d43; font-weight:600; }
.task-table--configurable :is(mark,time) { font-size:.8rem; }
.task-table--configurable time { color:#52677f; }
.task-table--configurable .task-table__action { justify-content:flex-end; }
@media (min-width:901px) {
  .task-table--configurable [data-column-header="actions"] { text-align:right; }
}
@media (max-width: 900px) {
  .task-table--configurable .skip-mobile { display:none; }
  .task-table--configurable .task-table__head { display: none; }
  .task-table--configurable .task-table__row { grid-template-columns: 1fr 1fr !important; }
  .task-table--configurable [data-column-cell]::before {
    content: attr(data-label);
    display: block;
    font-size: .75rem;
    color: #586977;
    margin-bottom: .2rem;
  }
  .task-table--configurable :is([data-column-cell="title"], [data-column-cell="actions"]) { grid-column: 1 / -1; }
  .task-table--configurable [data-column-cell="actions"]::before { display:none; }
  .task-table--configurable .task-table__action { border-top:1px solid #e5eaee; padding-top:.5rem; }
  .task-table--configurable .task-table__action a { padding-block:.4rem; }

  .task-table:not(.task-table--configurable) .task-table__head {
    display: none;
  }

  .task-table:not(.task-table--configurable) .task-table__row {
    grid-template-columns: 1fr 1fr;
    gap: 0.45rem 0.9rem;
    min-width: 0;
    padding: 0.9rem 1rem;
  }

  .task-table:not(.task-table--configurable) .task-table__row > [data-column-cell="id"] {
    grid-column: 1 / -1;
  }


  .task-table:not(.task-table--configurable) .task-table__action {
    justify-content: flex-end;
  }
}
.table-columns-enter-active, .table-columns-leave-active, .table-columns-move { transition: opacity .18s, transform .18s; }
.table-columns-enter-from, .table-columns-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) { .table-columns-enter-active, .table-columns-leave-active, .table-columns-move { transition: none; } }
</style>
