<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { ArrowLeft, ArrowRight, CircleCheck, Refresh, View, Lock, WarningFilled } from '@element-plus/icons-vue'
import { draftFeedback, toSchoolRow } from '@/api/adapters'
import type { ThesisDetail } from '@/api/theses'
import { getSchoolThesis } from '@/api/schoolReview'
import { useReadingAccess } from '@/composables/useReadingAccess'
import SensitiveFindingPanel from '@/components/app/SensitiveFindingPanel.vue'
import BrandMark from '@/components/app/BrandMark.vue'
import { useAuthStore } from '@/stores/auth'
import SchoolManuscripts from './SchoolManuscripts.vue'
import { canPerform, fileBinding, needsReason, type Command, type ReviewDraft } from '../preparation'

const props = defineProps<{
  detail: ThesisDetail | null
  draft?: ReviewDraft
  position: number
  total: number
  targeted: boolean
  backLabel?: string
  saving: boolean
  refreshing: boolean
  error: string
  notice: string
  noticeTone?: 'success' | 'warning' | 'danger'
}>()
const emit = defineEmits<{ back: []; move: [direction: number]; reload: []; command: [action: Command]; unavailable: [] }>()
const auth = useAuthStore()
const draftHint = '切换论文时保留，离开送审准备或刷新网页后清空'
const reader = ref<InstanceType<typeof SchoolManuscripts>>()
const readerKey = computed(() => fileBinding(props.detail))
const { paused, concealed, retry } = useReadingAccess(
  () => props.detail?.current_version?.files.length ? readerKey.value : null,
  async (binding, signal, readingCheck) => {
    const id = props.detail?.id
    if (!id) return false
    const fresh = await getSchoolThesis(id, { signal, readingCheck })
    return fresh.id === id && fileBinding(fresh) === binding
  },
  () => emit('unavailable'),
)
const heading = ref<HTMLElement>()
const errorPanel = ref<HTMLElement>()
watch(() => props.error, () => errorPanel.value?.focus(), { flush: 'post' })
const inspector = ref<HTMLElement>()
function inspect() {
  inspector.value?.focus({ preventScroll: true })
  inspector.value?.scrollIntoView({ block: 'start' })
}
function showStop(event: Event) {
  const section = event.target as HTMLDetailsElement
  if (section.open) section.scrollIntoView?.({ block: 'nearest' })
}
const approve = computed(() => canPerform(props.detail, 'PASS'))
const reject = computed(() => canPerform(props.detail, 'REJECT'))
const dispatch = computed(() => canPerform(props.detail, 'dispatch'))
const required = computed(() => needsReason(props.detail, props.draft?.decision))
const returnPages = computed(() => {
  const report = props.detail?.anonymization
  const source = report?.source_metadata
  const version = props.detail?.current_version
  if (!report?.report_id || report.stale || !source || !version || source.thesis_version_id !== version.id ||
      !version.files.some(file => file.purpose === 'anonymous' && file.file_id === source.file_id)) return ''
  const pages = new Set<number>()
  for (const finding of report.findings) {
    const n = finding.page_number
    if (finding.kind === 'SCHOOL_TERM' && finding.source === 'body' && n && n > 0 && n <= source.page_count) pages.add(n)
  }
  if (!pages.size) return ''
  const sample = [...pages].sort((a,b) => a-b).slice(0, 10).join('、')
  return `请核对匿名稿 PDF 物理第 ${sample} 页${pages.size > 10 ? '等共 ' + pages.size + ' 页' : ''}的敏感词提示，修改后重新检测。`
})
function includePages() {
  const draft = props.draft
  if (draft?.decision !== 'REJECT' || !returnPages.value || draft.REJECT.includes(returnPages.value)) return
  draft.REJECT = [draft.REJECT.trim(), returnPages.value].filter(Boolean).join('\n')
  draft.returnReportId = props.detail?.anonymization.report_id
  inspector.value?.querySelector<HTMLTextAreaElement>('[data-reason]')?.focus()
}
const title = computed(() =>
  dispatch.value ? '核对送出' : props.detail?.stage === 'PREPARING' ? '匿名核验' : '论文详情',
)
const status = computed(() => {
  if (props.detail?.dispatch_confirmed) return '已送出'
  return (
    (
      {
        READY_FOR_DISPATCH: '待送出',
        PREPARING: '待核验',
        UNDER_REVIEW: '评阅中',
        RESULT_PROCESSING: '待发布',
        DRAFT: '草稿',
        TERMINATED: '已终止',
        COMPLETED: '已完成',
      } as Record<string, string>
    )[props.detail?.stage ?? ''] ?? ''
  )
})
// 与队列和 StatusTag 同一状态同一语义色。
const tone = computed(() => {
  if (props.detail?.dispatch_confirmed) return 'neutral'
  return (
    (
      {
        PREPARING: 'info',
        READY_FOR_DISPATCH: 'success',
        UNDER_REVIEW: 'primary',
        RESULT_PROCESSING: 'processing',
        TERMINATED: 'danger',
        COMPLETED: 'success',
      } as Record<string, string>
    )[props.detail?.stage ?? ''] ?? 'neutral'
  )
})
onMounted(() => heading.value?.focus())
</script>
<template>
  <div class="desk">
    <header class="bar">
      <BrandMark compact />
      <button data-back-to-list :disabled="saving" @click="$emit('back')">
        <ArrowLeft />{{ backLabel || (targeted ? '返回完整列表' : '返回列表') }}
      </button>
      <h1 ref="heading" tabindex="-1" :title="detail?.current_version?.title">
        <span v-if="refreshing" role="status">正在刷新论文与核验权限…</span>
        <template v-else>{{ detail?.current_version?.title || '核对论文' }}</template>
      </h1>
      <span v-if="detail" class="version" :title="detail.id">
        <code>{{ detail.id.slice(0, 8) }}</code><template v-if="detail.current_version?.version_no"> · V{{ detail.current_version.version_no }}</template>
      </span>
      <div v-if="total > 1" class="moves">
        <span>{{ status }}　{{ position + 1 }} / {{ total }}</span>
        <button
          data-prev-paper
          aria-label="上一篇"
          :disabled="saving || position <= 0"
          @click="$emit('move', -1)"
        >
          <ArrowLeft />
        </button>
        <button
          data-next-paper
          :disabled="saving || position >= total - 1"
          @click="$emit('move', 1)"
        >
          下一篇<ArrowRight />
        </button>
      </div>
      <button
        v-if="detail && !paused"
        aria-label="刷新详情"
        title="刷新详情"
        :disabled="saving || refreshing"
        @click="$emit('reload')"
      >
        <Refresh />
      </button>
      <span class="account">{{ auth.user?.displayName }}</span>
    </header>
    <div v-if="error" ref="errorPanel" tabindex="-1" class="state failed" role="alert">
      <span>{{ error }}</span>
      <button type="button" @click="$emit('reload')">重新加载</button>
    </div>
    <div v-else-if="!detail || !draft" class="state" role="status">正在加载论文与核验权限…</div>
    <div v-else-if="paused" class="state halted" role="alert">
      暂时无法确认阅读权限，已暂停显示论文
      <button type="button" @click="retry">重新验证</button>
    </div>
    <template v-else>
      <SchoolManuscripts
        ref="reader"
        :style="{ visibility: concealed || refreshing ? 'hidden' : undefined }"
        @denied="emit('unavailable')"
        @inspect="inspect"
        :key="readerKey"
        :files="detail.current_version?.files ?? []"
      />
      <aside ref="inspector" tabindex="-1" class="review" :aria-label="title" :inert="refreshing">
        <div class="content">
          <h2>
            {{ title }}<span v-if="status" :data-tone="tone">{{ status }}</span>
          </h2>
          <dl>
            <dt>学生</dt>
            <dd>
              {{ detail.student?.name }} <code>{{ detail.student?.student_no }}</code>
            </dd>
            <dt>送审批次</dt>
            <dd>{{ detail.review_batch?.name }}</dd>
            <dt>专业</dt>
            <dd>{{ toSchoolRow(detail).discipline.name }}</dd>
          </dl>
          <p v-if="detail.dispatch_confirmed" class="message">已送出，待平台派单</p>
          <p v-else-if="detail.stage === 'DRAFT'" class="message">
            {{ draftFeedback(detail, 'school') || '等待学生提交' }}
          </p>
          <RouterLink
            v-else-if="['RESULT_PROCESSING', 'COMPLETED'].includes(detail.stage)"
            :to="{ path: '/school/results', query: { thesis: detail.id } }"
            >前往结果处理</RouterLink
          >
          <RouterLink v-else-if="detail.stage === 'UNDER_REVIEW'" to="/school/progress"
            >前往评审进度</RouterLink
          >
          <p v-else-if="detail.stage === 'TERMINATED'" class="message">已终止送审</p>
          <SensitiveFindingPanel
            :detail="detail"
            :busy="saving"
            school
            external-reader
            @locate="(page, term) => reader?.locate(page, term)"
            @check="$emit('command', 'check')"
          />
          <section v-if="reject || approve" class="decision">
            <h3>核验结论</h3>
            <div class="choice">
              <button
                v-if="approve && reject"
                data-decision="PASS"
                :disabled="saving"
                :aria-pressed="draft.decision === 'PASS'"
                @click="draft.decision = 'PASS'"
              >
                通过核验
              </button>
              <button
                v-if="reject"
                data-decision="REJECT"
                :disabled="saving"
                :aria-pressed="draft.decision === 'REJECT'"
                @click="draft.decision = 'REJECT'"
              >
                退回修改
              </button>
            </div>
            <template v-if="draft.decision">
              <label for="reason">
                {{ draft.decision === 'REJECT' ? '退回理由' : '通过说明' }}
                <em>{{ required ? '必填' : '选填' }}</em>
                <span v-if="draft.decision === 'REJECT'"><View />学生可见</span
                ><span v-else><Lock />仅内部可见</span>
              </label>
              <textarea
                id="reason"
                v-model="draft[draft.decision]"
                :key="draft.decision"
                rows="3"
                data-reason
                autocomplete="off"
                aria-describedby="reason-scope"
                :disabled="saving"
                :required="required"
                :placeholder="
                  draft.decision === 'PASS' ? '填写人工核验依据' : '说明需要修改的位置和内容'
                "
              ></textarea>
              <button v-if="draft.decision === 'REJECT' && returnPages" type="button" data-include-pages
                :disabled="saving || draft.REJECT.includes(returnPages)" @click="includePages">带入敏感词页码</button>
              <small id="reason-scope">{{ draftHint }}</small>
            </template>
          </section>
        </div>
        <details v-if="canPerform(detail, 'terminate')" class="stop" @toggle="showStop">
          <summary>终止送审</summary>
          <label for="stop-reason">终止理由（学生可见）</label>
          <textarea
            id="stop-reason"
            v-model="draft.terminate"
            rows="2"
            autocomplete="off"
            aria-describedby="stop-scope"
            :disabled="saving"
          ></textarea>
          <small id="stop-scope">{{ draftHint }}</small>
          <button
            data-action="terminate-thesis"
            :disabled="saving || !draft.terminate.trim()"
            @click="$emit('command', 'terminate')"
          >
            终止送审
          </button>
        </details>
        <footer v-if="notice || saving || approve || reject || dispatch">
          <p v-if="saving || notice" role="status" class="message" :class="!saving && noticeTone">
            <template v-if="!saving && noticeTone">
              <CircleCheck v-if="noticeTone === 'success'" aria-hidden="true" />
              <WarningFilled v-else aria-hidden="true" />
            </template>
            <span>{{ saving ? '正在提交…' : notice }}</span>
          </p>
          <template v-if="dispatch">
            <p>请核对批次和匿名稿，送出后由平台派单</p>
            <button class="primary" :disabled="saving" @click="$emit('command', 'dispatch')">确认送出</button>
          </template>
          <template v-else-if="approve || reject">
            <p v-if="draft.decision === 'REJECT'">退回后，学生可以修改并重新提交</p>
            <p v-else-if="!approve">当前不可通过，请核对检测结果和版本</p>
            <p v-else>核验通过后仍需单独确认送出</p>
            <button
              class="primary"
              data-confirm-decision
              :disabled="saving || !draft.decision || (required && !draft[draft.decision].trim())"
              @click="draft.decision && $emit('command', draft.decision)"
            >
              {{
                approve && !reject
                  ? '通过匿名核验'
                  : draft.decision === 'REJECT'
                    ? '确认退回'
                    : draft.decision === 'PASS'
                      ? '确认通过'
                      : '确认核验'
              }}
            </button>
          </template>
        </footer>
      </aside>
    </template>
  </div>
</template>

<style scoped>
.desk {
  height: 100dvh;
  display: grid;
  grid-template: auto minmax(0, 1fr) / minmax(0, 1fr) clamp(20rem, 26vw, 25rem);
  color: var(--color-text-body);
  font-size: 0.875rem;
}
.bar,
button,
.moves,
h2,
label,
label span {
  display: flex;
  gap: 0.5rem;
  align-items: center;
}
button {
  flex-shrink: 0;
  justify-content: center;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition:
    color var(--duration-fast),
    background-color var(--duration-fast),
    border-color var(--duration-fast);
}
button:disabled {
  color: var(--color-text-disabled);
  cursor: default;
}
svg {
  flex-shrink: 0;
  width: 1rem;
  height: 1rem;
}
code {
  font-family: var(--font-data);
}

/* 顶栏：返回、题名、版本、同组切换 */
.bar {
  grid-column: 1/-1;
  gap: 0.75rem;
  min-height: 3.5rem;
  padding: 0.5rem 1.25rem;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-bg);
}
.bar :deep(.brand__copy) {
  display: none;
}
.bar button {
  min-height: 2rem;
  padding: 0 0.5rem;
  color: var(--color-primary);
}
.bar button:hover:enabled {
  background: var(--color-surface-selected);
}
.bar button:disabled {
  color: var(--color-text-disabled);
}
h1 {
  min-width: 0;
  padding-left: 1rem;
  border-left: 1px solid var(--color-border);
  overflow: hidden;
  color: var(--color-text-strong);
  font-family: var(--font-display);
  font-size: 1.125rem;
  font-weight: 600;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}
h1:focus-visible {
  outline-offset: -2px;
}
.version {
  flex-shrink: 0;
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.moves {
  margin-left: auto;
  white-space: nowrap;
}
.moves span {
  margin-right: 0.25rem;
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
  font-variant-numeric: tabular-nums;
}
/* 单篇打开时没有切换组，刷新与账号仍靠右 */
:is(h1, .version) + :is([aria-label='刷新详情'], .account) {
  margin-left: auto;
}
.bar .moves button {
  border-color: var(--color-border-strong);
}
.bar .moves button:hover:enabled {
  border-color: var(--color-border-hover);
}
.bar .account {
  max-width: 8rem;
  padding-left: 0.75rem;
  border-left: 1px solid var(--color-border);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 整页状态 */
.state {
  grid-column: 1/-1;
  align-self: start;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 1rem;
  margin: 1rem 1.25rem;
  padding: 0.75rem 1rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
}
.state.failed {
  color: var(--color-status-danger-fg);
  background: var(--color-status-danger-bg);
  border-color: var(--color-status-danger-border);
}
.state.halted {
  color: var(--color-status-warning-fg);
  background: var(--color-status-warning-bg);
  border-color: var(--color-status-warning-border);
}
.state button {
  min-height: 2.25rem;
  padding: 0 0.875rem;
  border-color: var(--color-border-strong);
  background: var(--color-bg);
}
.state button,
a {
  color: var(--color-primary);
  font-weight: 550;
}

/* 核验区 */
.review {
  display: flex;
  min-height: 0;
  flex-direction: column;
  border-left: 1px solid var(--color-border-strong);
  background: var(--color-bg);
  overflow-wrap: anywhere;
}
.review:focus-visible {
  outline-offset: -2px;
}
.content {
  padding: 1rem 1.25rem 0.25rem;
  scroll-padding-block: 0.75rem;
  flex: 1;
  overflow: auto;
  scrollbar-width: thin;
}
h2 {
  justify-content: space-between;
  color: var(--color-text-strong);
  font-size: 1.125rem;
  font-weight: 600;
}
h2 span {
  padding: 0.0625rem 0.5rem;
  border: 1px solid var(--color-status-neutral-border);
  border-radius: var(--radius-xs);
  background: var(--color-status-neutral-bg);
  color: var(--color-status-neutral-fg);
  font-size: 0.75rem;
  font-weight: 550;
  line-height: 1.25rem;
}
h2 [data-tone='info'] {
  color: var(--color-status-info-fg);
  background: var(--color-status-info-bg);
  border-color: var(--color-status-info-border);
}
h2 [data-tone='success'] {
  color: var(--color-status-success-fg);
  background: var(--color-status-success-bg);
  border-color: var(--color-status-success-border);
}
h2 [data-tone='primary'] {
  color: var(--color-status-primary-fg);
  background: var(--color-status-primary-bg);
  border-color: var(--color-status-primary-border);
}
h2 [data-tone='processing'] {
  color: var(--color-status-processing-fg);
  background: var(--color-status-processing-bg);
  border-color: var(--color-status-processing-border);
}
h2 [data-tone='danger'] {
  color: var(--color-status-danger-fg);
  background: var(--color-status-danger-bg);
  border-color: var(--color-status-danger-border);
}
dl {
  display: grid;
  grid-template-columns: 4.5rem 1fr;
  gap: 0.25rem 0;
  margin: 0.75rem 0;
  line-height: 1.5;
}
dt {
  color: var(--color-text-secondary);
}
dd code {
  margin-left: 0.25rem;
  color: var(--color-text-secondary);
  font-family: inherit;
  font-size: 0.8125rem;
  font-variant-numeric: tabular-nums;
}
h3 {
  color: var(--color-text-strong);
  font-size: 1rem;
  font-weight: 600;
}
.review :deep(.sensitive-panel) {
  gap: 0.25rem;
  margin: 0;
  padding: 0.875rem 0;
  border: 0;
  border-top: 1px solid var(--color-border);
  border-radius: 0;
}
.review :deep(.finding-group + .finding-group) {
  margin-top: 0;
}

/* 结论与理由 */
.decision {
  padding: 0.875rem 0;
  border-top: 1px solid var(--color-border);
}
.choice {
  display: flex;
  gap: 0.5rem;
  margin: 0.625rem 0;
}
.choice:empty {
  display: none;
}
.choice button {
  flex: 1;
  height: 2.5rem;
  border-color: var(--color-border-strong);
}
.choice button:hover:enabled {
  border-color: var(--color-border-hover);
}
.choice button::before {
  content: '';
  width: 0.875rem;
  height: 0.875rem;
  border: 1px solid var(--color-border-hover);
  border-radius: 50%;
}
.choice button[aria-pressed='true'] {
  border-color: var(--color-primary);
  color: var(--color-primary);
  background: var(--color-surface-selected);
  font-weight: 550;
}
.choice button[aria-pressed='true']::before {
  border-color: var(--color-primary);
  background: var(--color-primary);
  box-shadow: inset 0 0 0 3px var(--color-bg);
}
label {
  margin: 0.875rem 0 0.375rem;
  color: var(--color-text-strong);
  font-weight: 600;
}
em {
  color: var(--color-warning);
  font-size: 0.75rem;
  font-style: normal;
  font-weight: 400;
}
label span {
  gap: 0.25rem;
  margin-left: auto;
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
  font-weight: 400;
}
textarea {
  display: block;
  width: 100%;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text-primary);
  line-height: 1.65;
  resize: vertical;
  transition: border-color var(--duration-fast);
}
textarea:hover:enabled {
  border-color: var(--color-border-hover);
}
textarea:focus-visible {
  border-color: var(--color-focus);
  outline-offset: 0;
}
textarea::placeholder {
  color: var(--color-text-tertiary);
  opacity: 1;
}
[data-include-pages] {
  min-height: 2rem;
  margin-top: 0.5rem;
  padding: 0 0.625rem;
  border-color: var(--color-border-strong);
  color: var(--color-primary);
  font-size: 0.8125rem;
  font-weight: 550;
}
[data-include-pages]:hover:enabled {
  border-color: var(--color-border-hover);
  background: var(--color-surface-hover);
}
:is(.decision, .stop) > small {
  display: block;
  margin-top: 0.375rem;
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
  line-height: 1.5;
  text-wrap: balance;
}

/* 终止送审：默认收起，展开后才出现危险按钮 */
.stop {
  flex-shrink: 0;
  max-height: 45%;
  padding: 0.5rem 1.25rem;
  border-top: 1px solid var(--color-border);
  overflow: auto;
  font-size: 0.8125rem;
}
.stop summary {
  width: fit-content;
  color: var(--color-text-secondary);
  line-height: 1.5rem;
  cursor: pointer;
}
.stop summary:hover,
.stop[open] summary {
  color: var(--color-danger);
}
.stop button {
  width: 100%;
  height: 2.5rem;
  margin: 0.625rem 0 0.25rem;
  background: var(--color-danger);
  color: var(--color-text-inverse);
  font-weight: 550;
}
.stop button:hover:enabled {
  background: var(--color-danger-hover);
}
footer {
  max-height: 45%;
  padding: 0.75rem 1.25rem 1rem;
  border-top: 1px solid var(--color-border);
  overflow: auto;
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
  line-height: 1.5;
}
.primary {
  width: 100%;
  height: 2.5rem;
  margin-top: 0.5rem;
  background: var(--color-primary);
  color: var(--color-text-inverse);
  font-size: 0.875rem;
  font-weight: 550;
}
.primary:hover:enabled {
  background: var(--color-primary-hover);
}
.primary:active:enabled {
  background: var(--color-primary-active);
}
:is(.stop button, .primary):disabled {
  border-color: var(--color-border);
  background: var(--color-status-neutral-bg);
  color: var(--color-text-disabled);
}
.stop[open] + footer:not(:has([role='status'])),
.stop[open] + footer > :not([role='status']) {
  display: none;
}
.message {
  display: flex;
  gap: 0.5rem;
  margin: 0.5rem 0;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--color-status-info-border);
  border-radius: var(--radius-sm);
  background: var(--color-status-info-bg);
  color: var(--color-status-info-fg);
  line-height: 1.5;
}
.message svg {
  margin-top: 0.125rem;
}
.message.success {
  color: var(--color-status-success-fg);
  background: var(--color-status-success-bg);
  border-color: var(--color-status-success-border);
}
.message.warning {
  color: var(--color-status-warning-fg);
  background: var(--color-status-warning-bg);
  border-color: var(--color-status-warning-border);
}
.message.danger {
  color: var(--color-status-danger-fg);
  background: var(--color-status-danger-bg);
  border-color: var(--color-status-danger-border);
}
footer .message {
  margin: 0 0 0.5rem;
}
@media (max-width: 1050px) {
  .bar {
    gap: 0.5rem;
    padding-inline: 0.875rem;
  }
  .bar .account {
    display: none;
  }
  h1 {
    font-size: 1rem;
    padding-left: 0.75rem;
  }
}
@media (max-width: 760px) {
  .desk {
    height: auto;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto;
  }
  .bar {
    flex-wrap: wrap;
    gap: 0.25rem 0.5rem;
    padding-block: 0.375rem 0.625rem;
  }
  .bar button {
    min-width: 2.5rem;
    min-height: 2.5rem;
  }
  .bar [data-back-to-list] {
    margin-left: -0.5rem;
  }
  .bar :deep(.brand) {
    display: none;
  }
  h1 {
    order: 2;
    flex-basis: 100%;
    border: none;
    padding: 0;
    white-space: normal;
  }
  .version {
    order: 3;
    flex: 1;
  }
  .review {
    border: none;
    border-top: 1px solid var(--color-border-strong);
  }
  .bar [aria-label='刷新详情'] {
    order: 3;
  }
  .content {
    padding: 1rem 1rem 0;
  }
  [data-include-pages] {
    min-height: 2.5rem;
  }
  .stop {
    padding: 0.5rem 1rem;
    max-height: none;
  }
  .stop summary {
    line-height: 2.5rem;
  }
  footer {
    padding-inline: 1rem;
  }
}
@media (max-width: 374px) {
  .moves span {
    display: none;
  }
}
</style>
