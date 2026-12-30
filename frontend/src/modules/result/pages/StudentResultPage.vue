<script setup lang="ts">
import TimeScopeSelect from '@/components/app/TimeScopeSelect.vue'
import { useTimeScope } from '@/composables/useTimeScope'
import { computed, defineAsyncComponent, nextTick, onMounted, ref, watch, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import BlindRail from '@/components/app/BlindRail.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import { useStudentPortalService } from '@/demo/serviceProvider'
import { getPublishedResult, type PublicationInfo, type ReviewOutcome } from '@/api/results'
import { apiErrorCode, apiStatus, isConflict } from '@/api/errors'
import { beijingTime } from '@/api/taskTiming'
import { createObjection, listMyObjections, type ObjectionRow } from '@/api/objections'
import { getThesis, listTheses } from '@/api/theses'
import { toStudentThesisDetail, toAnonymousResult } from '@/api/adapters'
import type { StudentObjectionInput, StudentResult, StudentThesisDetail } from '@/demo/types'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'
import StudentProgressTimeline from '@/modules/thesis/components/StudentProgressTimeline.vue'

import AnonymousResultTable from '../components/AnonymousResultTable.vue'
import ResultSummaryPanel from '../components/ResultSummaryPanel.vue'
import StudentObjectionForm from '../components/StudentObjectionForm.vue'
import StudentObjectionTimeline from '../components/StudentObjectionTimeline.vue'
import ObjectionPublication from '../components/ObjectionPublication.vue'
import StudentResultSelector from '../components/StudentResultSelector.vue'
import StudentScoreDimensions, { publicationDimensions } from '../components/StudentScoreDimensions.vue'
import PublicationSheet from '../components/PublicationSheet.vue'
import ReviewOutcomeNotice from '../components/ReviewOutcomeNotice.vue'

const timeScope = useTimeScope()
const demoEnabled = import.meta.env.VITE_DEMO_MODE === 'true'
const StudentDemoScenarioController = demoEnabled
  ? defineAsyncComponent(() => import('@/modules/thesis/components/StudentDemoScenarioController.vue'))
  : null
const service = demoEnabled ? useStudentPortalService() : null
const authStore = useAuthStore()
const route = useRoute()
const router = useRouter()

const theses = ref<StudentThesisDetail[]>([])
const selectedThesis = ref<StudentThesisDetail | null>(null)
type DisplayResult = Omit<StudentResult, 'dimensions'> & { dimensions: ReturnType<typeof publicationDimensions> }
const result = ref<DisplayResult | null>(null)
const publishedMeta = ref<PublicationInfo & { outcome: ReviewOutcome; ruleVersion: string; correctionPending?: boolean } | null>(null)
const objections = ref<ObjectionRow[]>([])
const history = computed(() => objections.value.slice(1))
const previousEdition = computed(() => {
  const number = objections.value[0]?.publication_no
  return number && number !== publishedMeta.value?.publication_no ? number : null
})
const loading = ref(true)
const error = ref('')
const feedback = ref('')
const feedbackKind = ref<'success' | 'notice' | 'error'>('notice')
const confirmationInput = ref<{ thesisId: string; input: StudentObjectionInput; publicationNo?: number } | null>(null)
const reloadContext = ref<{ thesisId: string; identity: string | null; message: string; input?: StudentObjectionInput }>()
let retry: { payload: string; key: string } | null = null
const submitting = ref(false)
const objectionForm = ref<InstanceType<typeof StudentObjectionForm>>()
const hasDraft = computed(() => objectionForm.value?.dirty ?? Boolean((error.value || loading.value) && reloadContext.value?.input))
const cancelConfirmation = ref<HTMLButtonElement>()
const confirmSubmission = ref<HTMLButtonElement>()
const pageRoot = ref<HTMLElement>()
const demoDialogOpen = ref(false)
let selectionRequest = 0

const selectedThesisId = computed(() => selectedThesis.value?.id ?? '')
const latestPublicEvent = computed(() => selectedThesis.value?.timeline.at(-1))
const unresolvedObjection = computed(
  () =>
    result.value?.objection && ['SUBMITTED', 'PROCESSING'].includes(result.value.objection.status),
)
const canCreateObjection = computed(
  () =>
    Boolean(result.value) &&
    selectedThesis.value?.allowedActions.includes('SUBMIT_OBJECTION') &&
    !unresolvedObjection.value,
)

function jumpToObjection(destination: 'form' | 'status') {
  const target = pageRoot.value?.querySelector<HTMLElement>(
    destination === 'form' ? '[data-objection-form] textarea' : '[data-objection-status]',
  )
  target?.focus()
  target?.scrollIntoView?.({ block: 'center' })
}

function errorMessage(value: unknown) {
  return value instanceof Error ? value.message : '页面加载失败，请重试。'
}

// 只有刚读取的列表可直接提供详情。切换论文和提交后重读时按 ID 核对最新阶段与操作权限。
async function loadSelected(target: StudentThesisDetail | string, successMessage = '', draft?: StudentObjectionInput) {
  const id = typeof target === 'string' ? target : target.id
  retry = null
  reloadContext.value = successMessage
    ? { thesisId: id, identity: timeScope.identity.value, message: successMessage, input: draft }
    : undefined
  const request = ++selectionRequest
  confirmationInput.value = null
  selectedThesis.value = null
  result.value = null
  objections.value = []
  publishedMeta.value = null
  loading.value = true
  error.value = ''
  feedback.value = ''
  try {
    if (demoEnabled && service) {
      const [thesis, published] = await Promise.all([service.getStudentThesis(id), service.getStudentResult(id)])
      if (request !== selectionRequest) return
      selectedThesis.value = thesis
      result.value = published
      return
    }
    if (!/^[\w-]+$/.test(id)) throw new Error('论文链接无效，请返回列表')
    const thesis = typeof target === 'string' ? toStudentThesisDetail(await getThesis(id)) : target
    if (request !== selectionRequest) return
    if (thesis.id !== id) throw new Error('论文不存在或不可见')
    const index = theses.value.findIndex(item => item.id === id)
    if (index !== -1) theses.value[index] = thesis
    selectedThesis.value = thesis
    if (thesis.stage !== 'COMPLETED') return
    const data = await getPublishedResult(id).catch(err => {
      if (apiStatus(err) === 404) return null
      throw err
    })
    if (request !== selectionRequest || !data) return
    if (data.thesis_id !== id) throw new Error('结果与当前论文不匹配，请重新加载')
    const rows = await listMyObjections(id)
    if (request !== selectionRequest) return
    if (rows.some(row => row.thesis_id && row.thesis_id !== id)) throw new Error('异议与当前论文不匹配，请重新加载')
    objections.value = rows
    const latest = rows[0]
    publishedMeta.value = {
      outcome: data.outcome, ruleVersion: data.rule_snapshot.version, correctionPending: data.correction_pending,
      published_at: data.published_at, publication_no: data.publication_no,
    }
    result.value = {
      thesisId: id, totalScore: data.total,
      conclusion: data.items[0]?.recommendation?.trim() || '未填写评审建议',
      publishedAt: data.published_at,
      dimensions: publicationDimensions(data.rule_snapshot, data.items),
      results: data.items.map(toAnonymousResult),
      objection: latest ? {
        id: latest.id, thesisId: id, reason: latest.reason, request: latest.request, attachments: [],
        status: latest.status as 'SUBMITTED' | 'PROCESSING' | 'RESOLVED',
        submittedAt: latest.created_at, publicResolution: latest.conclusion ?? undefined,
      } : undefined,
    }
  } catch (loadError) {
    if (request === selectionRequest) error.value = errorMessage(loadError)
  } finally {
    if (request === selectionRequest) {
      loading.value = false
      feedback.value = error.value && draft ? '' : successMessage
      feedbackKind.value = draft ? 'notice' : 'success'
    }
  }
}

const outsideScope = computed(() => selectedThesis.value && !theses.value.some(t => t.id === selectedThesisId.value))

function retryLoading() {
  const context = reloadContext.value
  if (context && context.thesisId === route.query.thesisId && context.identity === timeScope.identity.value) {
    return loadSelected(context.thesisId, context.message, context.input)
  }
  return loadPage()
}

let listGeneration = 0
function clearPage() {
  retry = null
  reloadContext.value = undefined
  feedback.value = ''
  listGeneration++
  selectionRequest++
  confirmationInput.value = null
  selectedThesis.value = null
  result.value = null
  objections.value = []
  publishedMeta.value = null
  theses.value = []
  error.value = ''
}

async function loadPage(allowDeepLink = true) {
  clearPage()
  const request = listGeneration
  loading.value = true
  try {
    const loaded =
      demoEnabled && service
        ? await service.listStudentTheses()
        : (await listTheses(...timeScope.request())).map(toStudentThesisDetail)
    if (request !== listGeneration) return
    theses.value = loaded
    if (!demoEnabled && route.query.thesisId !== undefined &&
        (typeof route.query.thesisId !== 'string' || !route.query.thesisId)) throw new Error('论文链接无效，请返回列表')
    const queryId = typeof route.query.thesisId === 'string' ? route.query.thesisId : ''
    const listed = loaded.find(thesis => thesis.id === queryId)
    if (!listed && queryId && allowDeepLink && !demoEnabled) {
      await loadSelected(queryId)
      return
    }
    const selected = listed
      ?? (!demoEnabled ? loaded.find(thesis => thesis.stage === 'COMPLETED') : null)
      ?? loaded[0]
    if (!selected) {
      loading.value = false
      if (queryId) await router.replace({ query: { ...route.query, thesisId: undefined } })
      return
    }
    if (queryId !== selected.id) {
      // 先标记本次选择，避免补全地址时路由监听器再读一次详情。
      selectedThesis.value = selected
      await router.replace({ path: route.path, query: { ...route.query, thesisId: selected.id } })
      if (request !== listGeneration || route.query.thesisId !== selected.id) return
    }
    await loadSelected(selected)
  } catch (loadError) {
    if (request !== listGeneration) return
    error.value = errorMessage(loadError)
    loading.value = false
  }
}

// 路由确认通过后再由 useTimeScope 同步筛选和个人偏好。
async function changeSelection(key: 'thesisId' | 'time_scope', value: string) {
  const scope = key === 'time_scope'
  const current = scope ? timeScope.scope.value : selectedThesisId.value
  if (!value || value === current) return
  const failure = await router.replace({ query: { ...route.query, [key]: value } })
  if (failure) {
    const select = pageRoot.value?.querySelector<HTMLSelectElement>(scope ? '[data-time-scope]' : '[data-student-result-selector]')
    if (select) select.value = current
  }
}

function requestObjectionConfirmation(input: StudentObjectionInput) {
  confirmationInput.value = { thesisId: selectedThesisId.value, input, publicationNo: publishedMeta.value?.publication_no }
  void nextTick(() => cancelConfirmation.value?.focus())
}

async function closeConfirmation() {
  confirmationInput.value = null
  await nextTick()
  const focusTarget =
    pageRoot.value?.querySelector<HTMLElement>('[data-action="submit-objection"]') ??
    pageRoot.value?.querySelector<HTMLElement>('[data-action="reload-results"], [data-objection-status]')
  focusTarget?.focus()
}

function trapConfirmationFocus(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    if (!submitting.value) void closeConfirmation()
    return
  }
  if (event.key !== 'Tab') return
  const controls = [cancelConfirmation.value, confirmSubmission.value].filter(
    (control): control is HTMLButtonElement => !!control && !control.disabled,
  )
  if (!controls.length) return
  event.preventDefault()
  const current = controls.indexOf(document.activeElement as HTMLButtonElement)
  const step = event.shiftKey ? -1 : 1
  controls[(current + step + controls.length) % controls.length]?.focus()
}

async function confirmObjection() {
  const confirmation = confirmationInput.value
  if (!confirmation || confirmation.thesisId !== selectedThesisId.value || !canCreateObjection.value || submitting.value) return
  const { thesisId, input, publicationNo } = confirmation
  const request = selectionRequest
  const session = authStore.sessionVersion
  submitting.value = true
  feedback.value = ''
  try {
    if (demoEnabled && service) await service.submitStudentObjection(thesisId, input)
    else {
      if (!publicationNo) throw new Error('未能取得发布版本，请刷新后重试')
      const body = { reason: input.reason, request: input.request, expected_publication_no: publicationNo }
      const payload = JSON.stringify([thesisId, body])
      if (retry?.payload !== payload) retry = { payload, key: crypto.randomUUID() }
      await createObjection(thesisId, body, { idempotencyKey: retry.key })
    }
    if (request !== selectionRequest) return
    await loadSelected(thesisId, '异议已提交，学校受理后会更新处理状态。')
    if (session === authStore.sessionVersion && selectedThesisId.value === thesisId) await closeConfirmation()
  } catch (submitError) {
    if (request !== selectionRequest) return
    if (isConflict(submitError)) {
      const message = apiErrorCode(submitError) === 'VERSION_CONFLICT'
        ? '评审结果已更新，请核对新版并重新确认。'
        : '异议办理状态已变化，请核对最新记录。'
      await loadSelected(thesisId, message, input)
      return
    }
    submitting.value = false
    feedbackKind.value = 'error'
    feedback.value = errorMessage(submitError)
    await closeConfirmation()
  } finally {
    if (session === authStore.sessionVersion) submitting.value = false
  }
}

watch(
  () => route.query.thesisId,
  (value) => {
    if (typeof value === 'string' && value && value !== selectedThesisId.value) void loadSelected(value)
    else if (value !== selectedThesisId.value) void loadPage()
  },
)

const removeGuard = router.beforeEach((to, from) => {
  if (to.path === from.path && to.query.thesisId === from.query.thesisId && to.query.time_scope === from.query.time_scope) return true
  return !submitting.value && (!hasDraft.value || window.confirm('异议尚未提交，确定放弃已填写的内容吗？'))
})
function beforeUnload(event: BeforeUnloadEvent) {
  if (submitting.value || hasDraft.value) {
    event.preventDefault()
    event.returnValue = ''
  }
}
onMounted(() => {
  window.addEventListener('beforeunload', beforeUnload)
  void loadPage()
})
watch([timeScope.scope, timeScope.identity, () => authStore.sessionVersion], () => {
  if (demoEnabled) return
  submitting.value = false
  if (authStore.user) void loadPage(false)
  else clearPage()
})
onBeforeUnmount(() => {
  listGeneration++
  selectionRequest++
  removeGuard()
  window.removeEventListener('beforeunload', beforeUnload)
})
</script>

<template>
  <PortalLayout
    :menu-items="portalMenus('student', demoEnabled)"
    active-path="/student/results"
    :context-label="demoEnabled ? '学生端 · 海岳大学' : '学生端 · ' + (authStore.user?.tenantCode ?? '本校')"
    :user-name="authStore.user?.displayName ?? (demoEnabled ? '林知远' : '学生')"
    :background-locked="Boolean(confirmationInput) || demoDialogOpen"
  >
    <div ref="pageRoot" class="student-result-page">
      <PageHeader v-if="demoEnabled"
        eyebrow="PAGE-012 · STUDENT RESULT"
        title="评审结果与异议"
        description="按本人论文查看公开进度和已发布结果；专家真实身份、联系方式和内部处理记录始终隐藏。"
      />
      <header v-else class="work-tools">
        <h1>评审结果与异议</h1>
        <TimeScopeSelect v-if="theses.length > 1 || outsideScope || timeScope.scope.value !== 'all'"
          compact :model-value="timeScope.scope.value" :meta="timeScope.meta.value" @update:model-value="changeSelection('time_scope', $event)" />
      </header>
      <BlindRail v-if="demoEnabled"
        audience="本人论文的公开进度、匿名评阅结果与异议状态"
        hidden-from="专家姓名、联系方式和内部处理记录"
        stage="结果查看"
      />

      <p v-if="feedback" class="student-result-page__feedback" :data-kind="feedbackKind" :role="feedbackKind === 'error' ? 'alert' : 'status'">{{ feedback }}</p>
      <section v-if="loading" class="student-result-page__state">正在加载本人论文…</section>
      <section v-else-if="error" class="student-result-page__state" role="alert">
        <p>{{ error }}</p>
        <button type="button" data-action="reload-results" @click="retryLoading">重新加载</button>
        <button v-if="!demoEnabled && route.query.thesisId !== undefined" type="button"
          @click="router.replace({ query: { ...route.query, thesisId: undefined } })">返回列表</button>
      </section>
      <section v-else-if="!selectedThesis" class="student-result-page__state">
        暂无本人论文记录。
      </section>

      <template v-else>
        <StudentResultSelector v-if="demoEnabled || theses.length > 1 || (outsideScope && theses.length)"
          :theses="outsideScope ? [selectedThesis, ...theses] : theses"
          :model-value="selectedThesis.id"
          @update:model-value="changeSelection('thesisId', $event)"
        />
        <p v-if="outsideScope" class="scope-note" role="status">当前论文不在所选时间范围内，已按链接单独显示</p>
        <StudentProgressTimeline v-if="!result || demoEnabled" :thesis="selectedThesis" />

        <template v-if="!result">
          <section v-if="selectedThesis.stage !== 'TERMINATED'" class="student-result-page__unpublished">
            <h2>结果尚未发布</h2>
            <p v-if="selectedThesis.stage === 'DRAFT'">
              <RouterLink v-if="!demoEnabled && selectedThesis.allowedActions.includes('EDIT_THESIS')"
                :to="{ path:'/student/thesis/edit', query:{ thesisId:selectedThesis.id } }">继续编辑并提交材料</RouterLink>
              <template v-else>请先在“我的论文”中完成材料提交</template>
            </p>
            <p v-else>评阅或学校汇总仍在进行，请等待学校统一发布。</p>
            <div v-if="latestPublicEvent" data-latest-public-event>
              <span>最近公开事件</span>
              <strong>{{ latestPublicEvent.message }}</strong>
              <time>{{ latestPublicEvent.occurredAt }}</time>
            </div>
          </section>
        </template>

        <template v-else>
          <PublicationSheet>
            <template #title>
              <h2>{{ selectedThesis.title }}</h2>
              <p>论文编号 {{ selectedThesis.anonymousId }}</p>
            </template>
            <section v-if="demoEnabled" class="student-result-page__summary">
              <div data-result-total>
                <span>综合总分</span>
                <strong>{{ result.totalScore.toFixed(1) }}</strong>
              </div>
              <div>
                <span>汇总结论</span>
                <strong>{{ result.conclusion }}</strong>
              </div>
              <div>
                <span>发布时间</span>
                <strong>{{ result.publishedAt }}</strong>
              </div>
            </section>
            <ResultSummaryPanel v-if="!demoEnabled && publishedMeta" :average="result.totalScore" :conclusion="result.conclusion" published>
              <ReviewOutcomeNotice audience="student" :outcome="publishedMeta.outcome" :rule-version="publishedMeta.ruleVersion"
                :publication="publishedMeta" :correction-pending="publishedMeta.correctionPending">
                <div v-if="result.objection || canCreateObjection" class="work-actions">
                  <button v-if="result.objection" type="button" data-jump-reply @click="jumpToObjection('status')">
                    {{ unresolvedObjection ? '查看异议进度' : '查看学校答复' }}<template v-if="previousEdition">（第 {{ previousEdition }} 版）</template>
                  </button>
                  <button v-if="canCreateObjection" type="button" data-jump-objection @click="jumpToObjection('form')">
                    <template v-if="previousEdition && publishedMeta.publication_no">对第 {{ publishedMeta.publication_no }} 版</template>提出异议
                  </button>
                </div>
              </ReviewOutcomeNotice>
            </ResultSummaryPanel>
            <AnonymousResultTable :rows="result.results" :summarized="!demoEnabled" />
            <StudentScoreDimensions :dimensions="result.dimensions" />
          </PublicationSheet>
          <details v-if="!demoEnabled" data-published-progress>
            <summary>查看送审进度</summary>
            <StudentProgressTimeline :thesis="selectedThesis" compact />
          </details>
          <StudentObjectionTimeline v-if="result.objection" :objection="result.objection">
            <ObjectionPublication v-if="!demoEnabled" :number="objections[0]?.publication_no" :current="publishedMeta?.publication_no" />
          </StudentObjectionTimeline>
          <details v-if="history.length" data-history>
            <summary>此前异议与答复（{{ history.length }}）</summary>
            <article v-for="item in history" :key="item.id">
              <ObjectionPublication :number="item.publication_no" :current="publishedMeta?.publication_no" /> ·
              <time :datetime="item.created_at">{{ beijingTime(item.created_at) }} 提交（北京时间）</time>
              <p>异议理由：{{ item.reason }}</p>
              <p v-if="item.request">处理诉求：{{ item.request }}</p>
              <p v-if="item.conclusion">学校结论：{{ item.conclusion }}</p>
            </article>
          </details>
          <StudentObjectionForm
            v-if="canCreateObjection"
            ref="objectionForm"
            :publication-no="publishedMeta?.publication_no"
            :pending="submitting"
            :allow-attachments="demoEnabled"
            :initial-input="reloadContext?.input"
            @request-submit="requestObjectionConfirmation"
          />
        </template>
      </template>
    </div>

    <StudentDemoScenarioController
      v-if="StudentDemoScenarioController"
      :enabled="demoEnabled"
      @changed="loadPage()"
      @reset-dialog-change="demoDialogOpen = $event"
    />

    <template #modal>
      <div v-if="confirmationInput" class="student-result-page__modal-backdrop">
        <section
          class="student-result-page__dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="objection-confirmation-title"
          @keydown="trapConfirmationFocus"
        >
          <h2 id="objection-confirmation-title">确认提交异议？</h2>
          <p>{{ selectedThesis?.title }} <span v-if="confirmationInput.publicationNo">· 第 {{ confirmationInput.publicationNo }} 版</span></p>
          <p>提交后不可撤回。同一论文只允许存在一个未解决异议。</p>
          <div>
            <button ref="cancelConfirmation" type="button" :disabled="submitting" @click="closeConfirmation">
              继续检查
            </button>
            <button
              ref="confirmSubmission"
              class="is-primary"
              type="button"
              data-action="confirm-objection"
              :disabled="submitting"
              @click="confirmObjection"
            >
              {{ submitting ? '正在提交…' : '确认提交' }}
            </button>
          </div>
        </section>
      </div>
    </template>
  </PortalLayout>
</template>

<style scoped>
.student-result-page {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1rem;
  min-width: 0;
  color: var(--color-text-body);
  font-size: 0.875rem;
}

.student-result-page .work-actions { order: 3; margin-left: auto; }
.scope-note { color: var(--color-text-secondary); font-size: 0.8125rem; }

.student-result-page__feedback,
.student-result-page__state,
.student-result-page__unpublished,
[data-history] {
  margin: 0;
  padding: 0.875rem 1rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
}

.student-result-page__feedback[data-kind='error'] {
  border-color: var(--color-status-danger-border);
  background: var(--color-status-danger-bg);
  color: var(--color-status-danger-fg);
}
.student-result-page__feedback[data-kind='notice'] {
  border-color: var(--color-status-info-border);
  background: var(--color-status-info-bg);
  color: var(--color-status-info-fg);
}
.student-result-page__feedback[data-kind='success'] {
  border-color: var(--color-status-success-border);
  background: var(--color-status-success-bg);
  color: var(--color-status-success-fg);
}

.student-result-page__state,
.student-result-page__unpublished {
  padding: 2rem 1rem;
  color: var(--color-text-secondary);
  text-align: center;
}
.student-result-page__state[role='alert'] p { color: var(--color-danger); }
.student-result-page__state button {
  min-height: var(--control-height);
  margin: 0.75rem 0.25rem 0;
  padding: 0 0.875rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-primary);
  font-weight: 550;
  cursor: pointer;
}
.student-result-page__state button:hover { border-color: var(--color-border-hover); background: var(--color-surface-hover); }

.student-result-page__unpublished h2 { margin: 0 0 0.25rem; color: var(--color-text-strong); font-size: 1.125rem; font-weight: 600; }
.student-result-page__unpublished a { color: var(--color-primary); font-weight: 550; text-decoration: underline; text-underline-offset: 0.2em; }
.student-result-page__unpublished div {
  display: grid;
  gap: 0.125rem;
  max-width: 32rem;
  margin: 1.25rem auto 0;
  padding-top: 1rem;
  border-top: 1px solid var(--color-border-subtle);
}
.student-result-page__unpublished strong { color: var(--color-text-primary); font-weight: 400; overflow-wrap: anywhere; }
.student-result-page__unpublished :is(span, time) { font-size: 0.8125rem; font-variant-numeric: tabular-nums; }

:is([data-published-progress], [data-history]) summary { width: fit-content; max-width: 100%; color: var(--color-primary); cursor: pointer; overflow-wrap: anywhere; }
[data-published-progress][open] summary { margin-bottom: 0.75rem; }
[data-history] summary { font-weight: 550; }
[data-history] article { margin-top: 0.75rem; padding-top: 0.75rem; border-top: 1px solid var(--color-border-subtle); }
[data-history] p { max-width: 46rem; margin: 0.375rem 0; line-height: 1.7; overflow-wrap: anywhere; white-space: pre-wrap; }
[data-history] time { color: var(--color-text-secondary); font-size: 0.8125rem; font-variant-numeric: tabular-nums; }

.student-result-page__summary {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  border-block: 1px solid var(--color-border);
}
.student-result-page__summary div { min-width: 0; padding: 0.875rem 1rem; }
.student-result-page__summary span { display: block; color: var(--color-text-secondary); font-size: 0.8125rem; }
.student-result-page__summary strong { color: var(--color-text-strong); font-size: 1.125rem; font-weight: 600; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.student-result-page__summary [data-result-total] strong { color: var(--color-primary); font-size: 1.75rem; }

.student-result-page__modal-backdrop {
  position: fixed;
  z-index: 100;
  display: grid;
  place-items: center;
  inset: 0;
  padding: 1rem;
  background: var(--color-overlay);
}

.student-result-page__dialog {
  width: min(100%, 30rem);
  min-width: 0;
  max-height: calc(100dvh - 2rem);
  overflow: auto;
  overflow-wrap: anywhere;
  padding: 1.25rem 1.5rem;
  border-radius: var(--radius-md);
  background: var(--color-bg);
  box-shadow: var(--shadow-lg);
  font-size: 0.875rem;
}
.student-result-page__dialog h2 { margin: 0; color: var(--color-text-strong); font-size: 1.125rem; font-weight: 600; }
.student-result-page__dialog p { margin-top: 0.5rem; color: var(--color-text-secondary); line-height: 1.65; }
.student-result-page__dialog h2 + p { color: var(--color-text-strong); }
.student-result-page__dialog div { display: flex; gap: 0.5rem; justify-content: flex-end; margin-top: 1.25rem; }
.student-result-page__dialog button {
  min-height: 2.5rem;
  padding: 0 1rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text-body);
  font-weight: 550;
  cursor: pointer;
  transition: background-color var(--duration-fast), border-color var(--duration-fast);
}
.student-result-page__dialog button:hover:enabled { border-color: var(--color-border-hover); background: var(--color-surface-hover); }
.student-result-page__dialog button.is-primary { border-color: var(--color-primary); background: var(--color-primary); color: var(--color-text-inverse); }
.student-result-page__dialog button.is-primary:hover:enabled { border-color: var(--color-primary-hover); background: var(--color-primary-hover); }
.student-result-page__dialog button:disabled { opacity: 0.55; cursor: default; }

@media (max-width: 640px) {
  .student-result-page { row-gap: 0.75rem; }
  .student-result-page .work-actions { margin-left: 0; }
  .student-result-page__dialog button { flex: 1; }
}
</style>
