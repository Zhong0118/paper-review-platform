<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { ArrowLeft, ArrowRight, Refresh, View, Lock } from '@element-plus/icons-vue'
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
        {{ detail.id.slice(0, 8) }}<template v-if="detail.current_version?.version_no"> · V{{ detail.current_version.version_no }}</template>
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
    <div v-if="error" ref="errorPanel" tabindex="-1" class="state" role="alert">
      <span>{{ error }}</span>
      <button type="button" @click="$emit('reload')">重新加载</button>
    </div>
    <div v-else-if="!detail || !draft" class="state" role="status">正在加载论文与核验权限…</div>
    <div v-else-if="paused" class="state" role="alert">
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
            {{ title }}<span>{{ status }}</span>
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
          <p v-if="saving || notice" role="status" class="message">
            {{ saving ? '正在提交…' : notice }}
          </p>
          <template v-if="dispatch">
            <p>请核对批次和匿名稿，送出后由平台派单</p>
            <button :disabled="saving" @click="$emit('command', 'dispatch')">确认送出</button>
          </template>
          <template v-else-if="approve || reject">
            <p v-if="draft.decision === 'REJECT'">退回后，学生可以修改并重新提交</p>
            <p v-else-if="!approve">当前不可通过，请核对检测结果和版本</p>
            <p v-else>核验通过后仍需单独确认送出</p>
            <button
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
  grid-template: auto minmax(0, 1fr) / minmax(0, 1fr) clamp(20rem, 24vw, 24rem);
  color: #192d43;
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
.bar {
  grid-column: 1/-1;
  background: #153b65;
  color: white;
  min-height: 3.875rem;
  gap: 1.15rem;
  padding: 0.65rem 1.4rem;
}
.bar :deep(.brand__copy) {
  display: none;
}
.bar :deep(.brand__seal) {
  color: var(--color-primary-active);
  background: white;
}
h1 {
  padding-left: 1.2rem;
  border-left: 1px solid #ffffff40;
  font-size: 1.08rem;
  font-weight: 550;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.version {
  background: #ffffff20;
  padding: 0.15rem 0.5rem;
  border-radius: 0.25rem;
}
.moves {
  margin-left: auto;
  gap: 0.7rem;
  white-space: nowrap;
}
.moves span {
  color: #d2e1f3;
}
.moves button {
  border: 1px solid #ffffff52;
  padding: 0.35rem 0.5rem;
}
button {
  flex-shrink: 0;
  cursor: pointer;
  justify-content: center;
  border-radius: 0.35rem;
}
.bar button {
  min-height: 2rem;
}
.bar button:focus-visible {
  outline: 2px solid white;
  outline-offset: 2px;
}
.bar button:hover:enabled {
  background: #ffffff18;
}
.bar .account {
  border-left: 1px solid #ffffff40;
  padding-left: 1rem;
  max-width: 8rem;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
svg {
  width: 1.05rem;
  height: 1.05rem;
}
.state {
  grid-column: 1/-1;
  align-self: start;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 1rem;
  margin: 1rem;
  padding: 0.6rem 0.8rem;
  background: var(--color-page);
}
.state button {
  min-height: 2.25rem;
  padding: 0.25rem 0.75rem;
  border: 1px solid currentColor;
}
.state button,
a {
  color: var(--color-primary);
  font-weight: 600;
}
.review {
  display: flex;
  min-height: 0;
  flex-direction: column;
  border-left: 1px solid #cfd9e6;
  background: white;
  overflow-wrap: anywhere;
}
.content {
  padding: 0.95rem 1.2rem 0.15rem;
  scroll-padding-block: 0.75rem;
  flex: 1;
  overflow: auto;
  scrollbar-width: thin;
}
h2 {
  justify-content: space-between;
  font-size: 1.12rem;
  font-weight: 600;
}
h2 span {
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--color-primary);
  background: var(--color-primary-soft);
  padding: 0.2rem 0.5rem;
  border-radius: 0.25rem;
}
dl {
  display: grid;
  grid-template-columns: 4.6rem 1fr;
  gap: 0.35rem 0;
  margin: 0.75rem 0;
}
dt {
  color: #607287;
}
code {
  font-size: 0.8rem;
  color: #506278;
  margin-left: 0.3rem;
}
h3 {
  font-size: 1rem;
  font-weight: 600;
}
.review :deep(.sensitive-panel) {
  border: 0;
  border-top: 1px solid #dce4ee;
  border-radius: 0;
  background: none;
  padding: 0.8rem 0;
  margin: 0;
  gap: 0.25rem;
}
.review :deep(.sensitive-panel h2) {
  font-weight: 600;
}
.review :deep(.sensitive-panel button) {
  font-size: 0.78rem;
  padding: 0.28rem 0.42rem;
}
.review :deep(.finding-group) {
  background: #fff8eb;
  padding: 0.65rem 0.85rem;
  border-radius: 0.4rem;
  border: none;
  color: #81440d;
}
.review :deep(.finding-group h3) {
  margin: 0;
  font-weight: 600;
}
.review :deep(.finding-group ul) {
  padding: 0;
}
.review :deep(.finding-group li) {
  margin-top: 0.45rem;
}
.review :deep(.finding-group button) {
  display: inline;
  margin-left: 0.4rem;
}
.review :deep(.finding-group p) {
  color: #59442d;
}
.review :deep(.finding-group small) {
  font-size: 0.75rem;
}
.decision,
.stop {
  padding: 0.75rem 0;
  border-top: 1px solid #dce4ee;
}
.choice {
  display: flex;
  gap: 0.6rem;
  margin: 0.6rem 0;
}
.choice:empty {
  display: none;
}
.choice button {
  flex: 1;
  border: 1px solid #cfdae6;
  height: 2.5rem;
}
.choice button::before {
  content: '';
  width: 0.85rem;
  height: 0.85rem;
  border: 1px solid #a3b2c4;
  border-radius: 50%;
}
.choice button[aria-pressed='true'] {
  border-color: var(--color-primary);
  color: var(--color-primary);
  background: #f0f6fd;
}
.choice button[aria-pressed='true']::before {
  border-color: var(--color-primary);
  background: var(--color-primary);
  box-shadow: inset 0 0 0 3px white;
}
label {
  font-weight: 600;
  margin: 0.9rem 0 0.5rem;
}
em {
  color: #9b5008;
  font-style: normal;
  font-weight: 400;
  font-size: 0.78rem;
}
label span {
  margin-left: auto;
  font-weight: 400;
  font-size: 0.8125rem;
  color: #506278;
}
textarea {
  display: block;
  border: 1px solid #c8d5e3;
  border-radius: 0.4rem;
  width: 100%;
  resize: vertical;
  padding: 0.65rem 0.8rem;
  line-height: 1.65;
}
textarea + small {
  display: block;
  margin-top: 0.35rem;
  font-size: 0.8125rem;
  color: #506278;
  text-wrap: balance;
}
.stop {
  color: #5b6e83;
  font-size: 0.82rem;
  padding: 0.5rem 1.2rem;
  overflow: auto;
  flex-shrink: 0;
  max-height: 45%;
}
.stop summary {
  cursor: pointer;
}
.stop button {
  border: 1px solid #edc4bb;
  color: #a23222;
  margin-top: 0.6rem;
  width: 100%;
  height: 2.25rem;
}
footer {
  padding: 0.8rem 1.2rem;
  border-top: 1px solid #dce4ee;
  font-size: 0.8rem;
  color: #506278;
  max-height: 45%;
  overflow: auto;
}
footer button {
  margin-top: 0.7rem;
  font-size: 0.94rem;
  font-weight: 550;
  color: white;
  background: var(--color-primary);
  width: 100%;
  height: 2.6rem;
}
.stop[open] + footer:not(:has([role='status'])),
.stop[open] + footer > :not([role='status']) {
  display: none;
}
footer button:hover:enabled {
  background: var(--color-primary-hover);
}
.message {
  background: #edf4fb;
  padding: 0.6rem;
  margin: 0.5rem 0;
}
@media (max-width: 1050px) {
  .bar {
    gap: 0.6rem;
    padding: 0.55rem 0.875rem;
  }
  .bar .account {
    display: none;
  }
  h1 {
    font-size: 0.92rem;
    padding-left: 0.6rem;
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
    gap: 0.45rem;
  }
  .bar :deep(.brand) {
    display: none;
  }
  .moves {
    gap: 0.35rem;
    font-size: 0.8rem;
  }
  .moves button {
    padding: 0.3rem;
  }
  h1 {
    order: 2;
    flex-basis: 100%;
    border: none;
    padding: 0;
  }
  .version {
    order: 1;
  }
  .review {
    border: none;
  }
  .bar [aria-label='刷新详情'] {
    margin-left: auto;
  }
  .content {
    padding: 1rem 1rem 0;
  }
  .stop {
    padding: 0.7rem 1rem;
    max-height: none;
  }
}
@media (max-width: 374px) {
  .moves span {
    display: none;
  }
}
</style>
