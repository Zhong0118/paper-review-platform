<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { Close } from '@element-plus/icons-vue'

import StatusTag from '@/components/app/StatusTag.vue'
import MaterialCheckHistory from './MaterialCheckHistory.vue'
import type { StudentAction, StudentThesisDetail, SubmissionSource } from '@/demo/types'

defineProps<{ thesis: StudentThesisDetail; live?: boolean }>()
const emit = defineEmits<{ close: []; action: [action: StudentAction] }>()
const drawer = ref<HTMLElement>()
const closeButton = ref<HTMLButtonElement>()

const sourceLabels: Record<SubmissionSource, string> = {
  STUDENT: '学生自提',
  SCHOOL_MANUAL: '学校代传',
  SCHOOL_BATCH: '学校批量导入',
}

function filePurposeLabel(purpose: StudentThesisDetail['files'][number]['purpose']) {
  return purpose === 'SCHOOL_ARCHIVE' ? '原始版' : '匿名版'
}

const fileStatus = {
  VALID: '已上传',
  REVIEW_REQUIRED: '需人工核验',
  PENDING: '待校验',
  INVALID: '文件校验未通过',
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
  if (event.key !== 'Tab') return
  const focusable = Array.from(
    drawer.value?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') ?? [],
  )
  if (focusable.length === 0) return
  const activeIndex = focusable.indexOf(document.activeElement as HTMLElement)
  const nextIndex = event.shiftKey
    ? activeIndex <= 0
      ? focusable.length - 1
      : activeIndex - 1
    : activeIndex < 0 || activeIndex === focusable.length - 1
      ? 0
      : activeIndex + 1
  event.preventDefault()
  focusable[nextIndex]?.focus()
}

onMounted(() => {
  void nextTick(() => closeButton.value?.focus())
})
</script>

<template>
  <div class="drawer-backdrop" @click.self="emit('close')">
    <aside
      ref="drawer"
      class="thesis-drawer"
      data-thesis-detail-drawer
      :data-thesis-id="thesis.id"
      role="dialog"
      aria-modal="true"
      aria-labelledby="thesis-detail-title"
      @keydown="handleKeydown"
    >
      <header>
        <div>
          <span>{{ thesis.anonymousId }} · {{ sourceLabels[thesis.submissionSource] }}</span>
          <h2 id="thesis-detail-title">{{ thesis.title || '未命名论文' }}</h2>
        </div>
        <button
          ref="closeButton"
          type="button"
          aria-label="关闭论文详情"
          data-action="close-detail"
          @click="emit('close')"
        >
          <Close aria-hidden="true" />
        </button>
      </header>

      <dl class="thesis-drawer__facts">
        <div>
          <dt>当前状态</dt>
          <dd v-if="thesis.publication?.correctionPending">更正处理中，第 {{ thesis.publication.number }} 版仍有效</dd>
          <dd v-else><StatusTag :status="thesis.stage" /></dd>
        </div>
        <div>
          <dt>送审批次</dt>
          <dd>{{ thesis.batchName }}</dd>
        </div>
        <div>
          <dt>学科专业</dt>
          <dd>{{ thesis.discipline.code }} {{ thesis.discipline.name }}</dd>
        </div>
        <div>
          <dt>更新时间</dt>
          <dd>{{ thesis.updatedAt }}</dd>
        </div>
      </dl>

      <section v-if="thesis.publicReason" class="thesis-drawer__reason">
        <h3>流程说明</h3>
        <p>{{ thesis.publicReason }}</p>
      </section>

      <MaterialCheckHistory v-if="live" :thesis-id="thesis.id" />

      <section>
        <h3>材料文件</h3>
        <ul v-if="thesis.files.length" class="thesis-drawer__files">
          <li v-for="file in thesis.files" :key="file.id">
            <strong>{{ filePurposeLabel(file.purpose) }}</strong>
            <span>{{ file.name }}</span>
            <small>
              <template v-if="file.size > 0">{{ (file.size / 1024 / 1024).toFixed(2) }} MB · </template>
              {{ fileStatus[file.validationStatus] }}
            </small>
          </li>
        </ul>
        <p v-else class="thesis-drawer__empty">暂无可展示的文件元数据。</p>
      </section>

      <section>
        <h3>公开时间线</h3>
        <ol v-if="thesis.timeline.length" class="thesis-drawer__timeline">
          <li v-for="event in [...thesis.timeline].reverse()" :key="event.id">
            <time>{{ event.occurredAt }}</time>
            <p>{{ event.message }}</p>
          </li>
        </ol>
        <p v-else class="thesis-drawer__empty">暂无公开流程记录。</p>
      </section>

      <footer>
        <button
          v-if="thesis.allowedActions.includes('EDIT_THESIS')"
          class="is-primary"
          type="button"
          data-action="edit-thesis"
          @click="emit('action', 'EDIT_THESIS')"
        >
          继续编辑
        </button>
        <button
          v-if="thesis.allowedActions.includes('DELETE_DRAFT')"
          class="is-danger"
          type="button"
          data-action="delete-draft"
          @click="emit('action', 'DELETE_DRAFT')"
        >
          删除草稿
        </button>
        <button
          v-if="thesis.allowedActions.includes('WITHDRAW_BEFORE_DISPATCH')"
          type="button"
          data-action="withdraw-before-dispatch"
          @click="emit('action', 'WITHDRAW_BEFORE_DISPATCH')"
        >
          撤回至草稿
        </button>
        <button
          v-if="thesis.allowedActions.includes('REQUEST_WITHDRAWAL')"
          type="button"
          data-action="request-withdrawal"
          @click="emit('action', 'REQUEST_WITHDRAWAL')"
        >
          申请撤回
        </button>
        <button
          v-if="thesis.allowedActions.includes('VIEW_RESULT')"
          class="is-primary"
          type="button"
          data-action="view-result"
          @click="emit('action', 'VIEW_RESULT')"
        >
          查看结果
        </button>
      </footer>
    </aside>
  </div>
</template>

<style scoped>
.drawer-backdrop {
  position: fixed;
  z-index: 60;
  inset: 0;
  display: flex;
  justify-content: end;
  background: var(--color-overlay);
}

.thesis-drawer {
  display: grid;
  width: min(34rem, 100%);
  height: 100%;
  align-content: start;
  gap: 1.25rem;
  grid-template-columns: minmax(0, 1fr);
  overflow-y: auto;
  padding: 1.25rem 1.5rem 0;
  background: var(--color-bg);
  box-shadow: var(--shadow-lg);
  color: var(--color-text-body);
  font-size: 0.875rem;
}

.thesis-drawer > header {
  display: flex;
  gap: 1rem;
  align-items: start;
  justify-content: space-between;
  padding-bottom: 1rem;
  border-bottom: 1px solid var(--color-border);
}

.thesis-drawer header span {
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
}

.thesis-drawer h2 {
  margin: 0.25rem 0 0;
  color: var(--color-text-strong);
  font-family: var(--font-display);
  font-size: 1.25rem;
  font-weight: 600;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.thesis-drawer h3 {
  margin: 0 0 0.5rem;
  color: var(--color-text-strong);
  font-size: 1rem;
  font-weight: 600;
}

.thesis-drawer header button {
  display: grid;
  width: 2.5rem;
  height: 2.5rem;
  flex: none;
  place-items: center;
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  cursor: pointer;
  transition: background-color var(--duration-fast);
}
.thesis-drawer header button:hover { background: var(--color-surface-hover); color: var(--color-text-strong); }
.thesis-drawer header svg { width: 1.125rem; height: 1.125rem; }

.thesis-drawer__facts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.75rem 1.5rem;
  margin: 0;
}
.thesis-drawer dt { color: var(--color-text-secondary); font-size: 0.8125rem; }
.thesis-drawer dd {
  margin: 0.125rem 0 0;
  color: var(--color-text-primary);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.thesis-drawer__files,
.thesis-drawer__timeline {
  margin: 0;
  padding: 0;
  list-style: none;
}
.thesis-drawer__files li,
.thesis-drawer__timeline li {
  display: grid;
  gap: 0.125rem 0.75rem;
  padding: 0.625rem 0;
  border-top: 1px solid var(--color-border-subtle);
}
.thesis-drawer__files li { grid-template-columns: 4rem minmax(0, 1fr); }
.thesis-drawer__files strong { color: var(--color-text-secondary); font-weight: 400; }
.thesis-drawer__files small { grid-column: 2; }
.thesis-drawer__files span,
.thesis-drawer__timeline p { color: var(--color-text-primary); overflow-wrap: anywhere; }
.thesis-drawer__timeline li { grid-template-columns: 9.5rem minmax(0, 1fr); }
.thesis-drawer__timeline p { white-space: pre-line; }
.thesis-drawer time,
.thesis-drawer small { color: var(--color-text-secondary); font-size: 0.8125rem; font-variant-numeric: tabular-nums; }

.thesis-drawer__timeline p,
.thesis-drawer__empty { margin: 0; line-height: 1.6; }
.thesis-drawer__empty { color: var(--color-text-secondary); }

.thesis-drawer__reason {
  padding: 0.75rem 1rem;
  border: 1px solid var(--color-status-warning-border);
  border-radius: var(--radius-sm);
  background: var(--color-status-warning-bg);
}
.thesis-drawer__reason h3 { margin-bottom: 0.25rem; font-size: 0.875rem; }
.thesis-drawer__reason p {
  margin: 0;
  color: var(--color-text-strong);
  line-height: 1.65;
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.thesis-drawer > footer {
  position: sticky;
  bottom: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-inline: -1.5rem;
  padding: 0.75rem 1.5rem;
  border-top: 1px solid var(--color-border);
  background: var(--color-bg);
}
.thesis-drawer > footer:empty { padding: 0.5rem; border: 0; }

.thesis-drawer footer button {
  min-height: 2.5rem;
  padding: 0 1rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-primary);
  font-weight: 550;
  cursor: pointer;
  transition: border-color var(--duration-fast), background-color var(--duration-fast);
}
.thesis-drawer footer button:hover { border-color: var(--color-border-hover); background: var(--color-surface-hover); }
.thesis-drawer footer button.is-primary { border-color: var(--color-primary); background: var(--color-primary); color: var(--color-text-inverse); }
.thesis-drawer footer button.is-primary:hover { border-color: var(--color-primary-hover); background: var(--color-primary-hover); }
.thesis-drawer footer button.is-danger { color: var(--color-danger); }

@media (max-width: 480px) {
  .thesis-drawer { gap: 1rem; padding: 1rem 1rem 0; }
  .thesis-drawer > footer { margin-inline: -1rem; padding-inline: 1rem; }
  .thesis-drawer__facts { grid-template-columns: minmax(0, 1fr); gap: 0.5rem; }
  .thesis-drawer__facts div { display: grid; grid-template-columns: 5rem minmax(0, 1fr); align-items: baseline; }
  .thesis-drawer dd { margin: 0; }
  .thesis-drawer__timeline li { grid-template-columns: minmax(0, 1fr); }
}
</style>
