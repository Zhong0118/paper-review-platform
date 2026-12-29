<script setup lang="ts">
import StatusTag from '@/components/app/StatusTag.vue'
import type {
  DemoAction,
  DemoThesisSummary,
  StudentThesisDetail,
  SubmissionSource,
} from '@/demo/types'

type ThesisRow = DemoThesisSummary | StudentThesisDetail

const props = defineProps<{ rows: ThesisRow[]; selectedThesisId?: string | null; live?: boolean }>()
const emit = defineEmits<{
  action: [action: DemoAction, row: ThesisRow]
  detail: [row: ThesisRow]
  select: [id: string]
}>()

const sourceLabels: Record<SubmissionSource, string> = {
  STUDENT: '学生自提',
  SCHOOL_MANUAL: '学校代传',
  SCHOOL_BATCH: '学校批量导入',
}

function responsibilityLabel(row: ThesisRow) {
  if (props.live) {
    if ('publication' in row && row.publication) {
      const { number, correctionPending } = row.publication
      return correctionPending ? `第 ${number} 版仍有效` : `已发布第 ${number} 版`
    }
    if (row.allowedActions.includes('VIEW_RESULT')) return '已发布'
    if (row.stage === 'TERMINATED') return '查看终止原因'
    if (row.stage === 'UNDER_REVIEW') return '等待评阅完成'
    if (row.stage === 'RESULT_PROCESSING') return '等待学校发布'
    if (row.stage === 'READY_FOR_DISPATCH') return '等待平台派单'
    if (row.stage === 'SUBMITTED' || row.stage === 'PREPARING') return '等待学校审核'
  }
  if (row.submissionSource === 'STUDENT' && row.stage === 'DRAFT') {
    return row.allowedActions.includes('DELETE_DRAFT') ? '请完善材料并提交' : '请修改后重新提交'
  }
  if (row.submissionSource !== 'STUDENT' && row.stage !== 'COMPLETED') return '学校可继续处理'
  return '无需处理'
}

function selectRow(row: ThesisRow) {
  emit('select', row.id)
}

function emitAction(action: DemoAction, row: ThesisRow) {
  selectRow(row)
  emit('action', action, row)
}

function openRowDetail(row: ThesisRow) {
  selectRow(row)
  emit('detail', row)
}

function showContextAction(row: ThesisRow) {
  return !props.selectedThesisId || row.id === props.selectedThesisId
}
</script>

<template>
  <div class="thesis-table-wrap">
    <table class="thesis-table" :class="{ live }" role="grid">
      <thead>
        <tr>
          <th>论文</th>
          <th>批次</th>
          <th>专业代码 / 名称</th>
          <th v-if="!live">接入来源</th>
          <th>状态</th>
          <th>{{ live ? '办理进展' : '当前责任' }}</th>
          <th>更新时间</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="row.id"
          :data-thesis-id="row.id"
          :aria-selected="row.id === selectedThesisId"
          :class="{ 'is-selected': row.id === selectedThesisId }"
          tabindex="0"
          @click="selectRow(row)"
          @keydown.enter.self.prevent="selectRow(row)"
          @keydown.space.self.prevent="selectRow(row)"
        >
          <td data-label="论文">
            <strong>{{ row.title }}</strong>
            <small :title="live ? row.id : undefined">{{ row.anonymousId }}</small>
          </td>
          <td data-label="批次">{{ row.batchName }}</td>
          <td data-label="专业代码 / 名称">
            <code>{{ row.discipline.code }}</code>
            <span>{{ row.discipline.name }}</span>
          </td>
          <td v-if="!live" data-label="接入来源">
            <span class="source-badge" :data-source="row.submissionSource">
              {{ sourceLabels[row.submissionSource] }}
            </span>
          </td>
          <td data-label="状态">
            <StatusTag v-if="'publication' in row && row.publication?.correctionPending" status="RESULT_PROCESSING" label="更正处理中" />
            <StatusTag v-else :status="row.stage" />
          </td>
          <td :data-label="live ? '办理进展' : '当前责任'">
            <span class="responsibility">{{ responsibilityLabel(row) }}</span>
          </td>
          <td data-label="更新时间">
            <time>{{ row.updatedAt }}</time>
          </td>
          <td data-label="操作" class="thesis-table__actions">
            <button
              v-if="(live || showContextAction(row)) && row.allowedActions.includes('EDIT_THESIS')"
              type="button"
              data-action="edit-thesis"
              @click.stop="emitAction('EDIT_THESIS', row)"
            >
              编辑
            </button>
            <button
              v-if="showContextAction(row) && row.allowedActions.includes('VIEW_THESIS')"
              type="button"
              data-action="view-thesis"
              @click.stop="emitAction('VIEW_THESIS', row)"
            >
              查看
            </button>
            <button
              v-if="showContextAction(row) && row.allowedActions.includes('DELETE_DRAFT')"
              type="button"
              data-action="delete-draft"
              @click.stop="emitAction('DELETE_DRAFT', row)"
            >
              删除草稿
            </button>
            <button
              v-if="
                showContextAction(row) && row.allowedActions.includes('WITHDRAW_BEFORE_DISPATCH')
              "
              type="button"
              data-action="withdraw-before-dispatch"
              @click.stop="emitAction('WITHDRAW_BEFORE_DISPATCH', row)"
            >
              撤回
            </button>
            <button
              v-if="showContextAction(row) && row.allowedActions.includes('REQUEST_WITHDRAWAL')"
              type="button"
              data-action="request-withdrawal"
              @click.stop="emitAction('REQUEST_WITHDRAWAL', row)"
            >
              申请撤回
            </button>
            <button
              v-if="(live || showContextAction(row)) && row.allowedActions.includes('VIEW_RESULT')"
              type="button"
              data-action="view-result"
              @click.stop="emitAction('VIEW_RESULT', row)"
            >
              查看结果
            </button>
            <button type="button" data-action="open-detail" @click.stop="openRowDetail(row)">
              详情
            </button>
          </td>
        </tr>
      </tbody>
    </table>
    <p v-if="rows.length === 0" class="thesis-table__empty">暂无论文记录</p>
  </div>
</template>

<style scoped>
.thesis-table-wrap {
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
}

.thesis-table {
  width: 100%;
  border-collapse: collapse;
  color: var(--color-text-body);
  font-size: 0.875rem;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
}

.thesis-table th {
  padding: 0.625rem 0.75rem;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface-header);
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
  font-weight: 500;
  text-align: left;
  white-space: nowrap;
}

.thesis-table td {
  padding: 0.75rem;
  border-bottom: 1px solid var(--color-border-subtle);
  overflow-wrap: anywhere;
  vertical-align: middle;
}

.thesis-table tbody tr:last-child td {
  border-bottom: 0;
}

.thesis-table tbody tr {
  cursor: pointer;
  transition: background-color var(--duration-fast);
}

.thesis-table tbody tr:hover {
  background: var(--color-surface-hover);
}

.thesis-table tbody tr.is-selected {
  background: var(--color-surface-selected);
}

.thesis-table tr.is-selected td:first-child {
  box-shadow: inset 2px 0 var(--color-primary);
}

.thesis-table tbody tr:focus-visible {
  outline-offset: -2px;
}

.thesis-table :is(th, td):first-child {
  padding-left: 1rem;
}

.thesis-table :is(th, td):last-child {
  padding-right: 1rem;
  text-align: right;
}

.thesis-table td strong,
.thesis-table td small,
.thesis-table td code,
.thesis-table td > span:not(.source-badge) {
  display: block;
}

.thesis-table td strong {
  max-width: 26rem;
  color: var(--color-text-strong);
  font-weight: 600;
}

.thesis-table td small,
.thesis-table td code {
  color: var(--color-text-secondary);
  font-family: var(--font-data);
  font-size: 0.75rem;
}

.thesis-table td small {
  margin-top: 0.125rem;
}

.source-badge {
  display: inline-block;
  padding: 0.0625rem 0.5rem;
  border: 1px solid var(--color-status-neutral-border);
  border-radius: var(--radius-xs);
  background: var(--color-status-neutral-bg);
  color: var(--color-status-neutral-fg);
  font-size: 0.75rem;
  font-weight: 550;
  line-height: 1.25rem;
  white-space: nowrap;
}

.source-badge[data-source='SCHOOL_MANUAL'],
.source-badge[data-source='SCHOOL_BATCH'] {
  border-color: var(--color-status-info-border);
  background: var(--color-status-info-bg);
  color: var(--color-status-info-fg);
}

.responsibility,
.thesis-table time {
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
}

.thesis-table__actions {
  white-space: nowrap;
}

.thesis-table__actions button {
  min-height: 2rem;
  margin-left: 0.875rem;
  color: var(--color-primary);
  font-weight: 550;
  cursor: pointer;
}

.thesis-table__actions button:first-child {
  margin-left: 0;
}

.thesis-table__actions button:hover {
  color: var(--color-primary-active);
  text-decoration: underline;
  text-underline-offset: 0.25em;
}

.thesis-table__actions [data-action='open-detail'] {
  color: var(--color-text-secondary);
}

.thesis-table__actions :is([data-action='delete-draft'], [data-action^='withdraw'], [data-action='request-withdrawal']) {
  color: var(--color-status-warning-fg);
}

.thesis-table__empty {
  margin: 0;
  padding: 2.5rem 1rem;
  color: var(--color-text-secondary);
  font-size: 0.875rem;
  text-align: center;
}

/* 窄屏逐条：题名与状态在首行，字段依次向下，操作收尾 */
@media (max-width: 900px) {
  .thesis-table,
  .thesis-table tbody {
    display: block;
  }

  .thesis-table thead {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .thesis-table tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.25rem 0.75rem;
    padding: 0.875rem 1rem;
  }

  .thesis-table tr + tr {
    border-top: 1px solid var(--color-border);
  }

  .thesis-table tr.is-selected {
    box-shadow: inset 2px 0 var(--color-primary);
  }

  .thesis-table tr.is-selected td:first-child {
    box-shadow: none;
  }

  .thesis-table td,
  .thesis-table td:is(:first-child, :last-child) {
    display: flex;
    grid-column: 1 / -1;
    gap: 0.25rem 0.5rem;
    align-items: baseline;
    padding: 0;
    border: 0;
    box-shadow: none;
    text-align: left;
  }

  .thesis-table td::before {
    flex: 0 0 5rem;
    color: var(--color-text-secondary);
    content: attr(data-label);
    font-size: 0.8125rem;
  }

  .thesis-table td[data-label='专业代码 / 名称']::before {
    content: '专业';
  }

  .thesis-table td[data-label='论文'] {
    display: block;
    grid-area: 1 / 1;
    margin-bottom: 0.25rem;
  }

  .thesis-table td[data-label='状态'] {
    grid-area: 1 / 2;
    align-self: start;
  }

  .thesis-table td:is([data-label='论文'], [data-label='状态'], .thesis-table__actions)::before {
    display: none;
  }

  .thesis-table td.thesis-table__actions {
    flex-wrap: wrap;
    gap: 0 1.25rem;
    margin-top: 0.375rem;
    border-top: 1px solid var(--color-border-subtle);
    padding-top: 0.25rem;
  }

  .thesis-table__actions button {
    min-height: 2.5rem;
    margin: 0;
  }

  .thesis-table__actions [data-action='open-detail'] {
    margin-left: auto;
  }
}
</style>
