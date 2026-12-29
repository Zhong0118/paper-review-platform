<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { ArrowLeft } from '@element-plus/icons-vue'
import BlindRail from '@/components/app/BlindRail.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import StatusTag from '@/components/app/StatusTag.vue'
import { useScenarioService } from '@/demo/serviceProvider'
import { getReviewDraft, getReviewResult, getReviewRules, saveReviewDraft, submitFinalReview, type ReviewRule, type SavedReviewDraft } from '@/api/review'
import { getMaterials, listExpertTasks } from '@/api/expertTasks'
import { apiErrorCode, apiStatus, isAccessDenied } from '@/api/errors'
import { useReadingAccess } from '@/composables/useReadingAccess'
import { toExpertTask, type ExpertTaskItem } from '../task'
import { hasAllScores, type ReviewScoreDraft, type ReviewScoreInput } from '../scoring'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'
import RealAnonymousDocumentPane from '../components/RealAnonymousDocumentPane.vue'
import AnonymousDocumentPane from '../components/AnonymousDocumentPane.vue'
import ReviewFormPane from '../components/ReviewFormPane.vue'
import type { CheckAck } from '@/api/reviewChecks'
import RealCorrectionPanel from '@/modules/result/components/RealCorrectionPanel.vue'
import WorkspaceSplitter from '../components/WorkspaceSplitter.vue'

const router = useRouter()
const route = useRoute()
const auth = useAuthStore()
const demoEnabled = import.meta.env.VITE_DEMO_MODE === 'true'
const ExpertDemoScenarioController = demoEnabled
  ? defineAsyncComponent(() => import('@/modules/expert-management/components/ExpertDemoScenarioController.vue'))
  : null
const service = demoEnabled ? useScenarioService() : null
const demoDialogOpen = ref(false)

const reviewForm = ref<InstanceType<typeof ReviewFormPane>>()
const task = ref<ExpertTaskItem | null>(null)
const locked = ref(true)
const saving = ref(false)
const saveUnconfirmed = ref(false)
const notice = ref('')
const loadError = ref('')
const retryableLoad = ref(false)
const finalAcknowledged = ref(false)
/** 已保存草稿（刷新后由服务读回并回填表单；服务投影在 expert 视角下可见）。 */
const draft = ref<ReviewScoreDraft | null>(null)
const rule = ref<ReviewRule | null>(null)
/** 自动保存指示（演示：保存动作成功后显示，2.4s 后淡出）。 */
const autosaveVisible = ref(false)
let autosaveHideTimer: ReturnType<typeof setTimeout> | null = null

const overdue = computed(() => task.value?.overdue === true)
const submitted = computed(() => task.value?.status === 'SUBMITTED')
const formLocked = computed(() => locked.value || submitted.value || submitPending.value)

async function loadDemo() {
  if (!service) return
  try {
    const tasks = await service.listExpertTasks({ own: true })
    // 本人当前在评/已提交任务：工作台一次只处理一条（单专家评审约束）。
    const current =
      tasks.find((item) => ['IN_REVIEW', 'SUBMITTED'].includes(item.status)) ??
      tasks.find((item) => item.status === 'INVITED') ??
      tasks[0]
    if (!current) {
      loadError.value = '未找到当前可评阅的任务。'
      return
    }
    task.value = current
    locked.value = current.status === 'SUBMITTED'
    // 刷新后恢复草稿：工作台在评任务（IN_REVIEW）且已保存过草稿时回填表单。
    if (current.status === 'IN_REVIEW') draft.value = (await service.getSnapshot()).review?.scoreInput ?? null
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : '任务加载失败。'
  }
}

// Never store expert comments in browser storage. The queue belongs to this loaded identity/task.
let revision = 0
let attempt: ReviewScoreDraft | null = null
let flight: Promise<boolean> | null = null
const latest = shallowRef<ReviewScoreDraft | null>(null)
const conflict = ref(false)
const compared = shallowRef<SavedReviewDraft | null>(null)
const formKey = ref(0)
let submitKey: { signature: string; key: string } | null = null
let finalRequest: { receipt: Promise<unknown>; session: number } | null = null

function unpackDraft(saved: SavedReviewDraft) {
  if (!Number.isSafeInteger(saved.revision) || saved.revision < 0)
    throw new Error('服务器未返回有效的草稿版本，请重新加载')
  const { revision: version, ...fields } = saved
  revision = version
  return version ? fields as ReviewScoreDraft : null
}

let loadGeneration = 0
let reviewFileId = ''
const taskMessage = ref<HTMLElement>()
function clearRealTask() {
  loadGeneration++
  reviewFileId = ''
  flight = null
  attempt = null
  latest.value = null
  conflict.value = false
  compared.value = null
  submitKey = null
  finalRequest = null
  revision = 0
  task.value = null
  draft.value = null
  rule.value = null
  locked.value = true
  loadError.value = ''
  notice.value = ''
  retryableLoad.value = false
  autosaveVisible.value = false
  if (autosaveHideTimer !== null) clearTimeout(autosaveHideTimer)
  autosaveHideTimer = null
  saving.value = false
  saveUnconfirmed.value = false
  pendingInput.value = null
  pendingAck.value = undefined
  submitDialogOpener.value = null
  submitError.value = ''
  submitPending.value = false
  correctionOpen.value = false
  showOriginal.value = false
}

async function loadRealTask() {
  clearRealTask()
  const generation = loadGeneration
  const id = route.query.task_id
  if (typeof id !== 'string' || !id) {
    loadError.value = '请从任务列表选择要评阅的任务。'
    return
  }
  try {
    const rows = await listExpertTasks()
    if (generation !== loadGeneration) return
    const current = rows.find(row => row.id === id)
    if (finalAcknowledged.value && current?.status === 'IN_REVIEW') {
      retryableLoad.value = true
      loadError.value = '任务状态尚未更新，请稍后重新加载。'
      return
    }
    if (!current || !['IN_REVIEW', 'SUBMITTED'].includes(current.status)) {
      loadError.value = '任务不存在或当前不可评阅。'
      return
    }
    const [loadedRule, saved] = await Promise.all([
      getReviewRules(id),
      current.status === 'SUBMITTED' ? getReviewResult(id) : getReviewDraft(id),
    ])
    if (generation !== loadGeneration) return
    rule.value = loadedRule
    draft.value = current.status === 'SUBMITTED' ? saved as ReviewScoreInput : unpackDraft(saved as SavedReviewDraft)
    task.value = toExpertTask(current)
    locked.value = current.status !== 'IN_REVIEW'
  } catch (err) {
    if (generation === loadGeneration && !closeIfDenied(err)) {
      retryableLoad.value = true
      loadError.value = err instanceof Error ? err.message : '任务加载失败。'
    }
  }
}

onMounted(() => { if (demoEnabled) void loadDemo() })
// Register after dialog state is initialized (below).
onBeforeUnmount(() => {
  loadGeneration++
  if (autosaveHideTimer !== null) {
    clearTimeout(autosaveHideTimer)
    autosaveHideTimer = null
  }
})

/** 从服务端投影重新载入当前任务（提交后刷新状态，页面反映最新流转）。 */
async function reloadCurrentTask() {
  if (!service) { await loadRealTask(); return }
  const tasks = await service.listExpertTasks({ own: true })
  const current = tasks.find((item) => item.id === task.value?.id) ?? tasks[0] ?? null
  task.value = current
  locked.value = current?.status === 'SUBMITTED'
}

/** 演示场景装载后整页重读服务投影：任务、草稿与提交锁定全部刷新。 */
async function reloadWorkspaceProjection() {
  await reloadCurrentTask()
  draft.value = service && task.value?.status === 'IN_REVIEW' ? (await service.getSnapshot()).review?.scoreInput ?? null : null
}

function showSaved() {
  notice.value = '草稿已保存。'
  autosaveVisible.value = true
  if (autosaveHideTimer !== null) clearTimeout(autosaveHideTimer)
  autosaveHideTimer = setTimeout(() => { autosaveVisible.value = false }, 2400)
}

function edited(input: ReviewScoreDraft) {
  pendingInput.value = null
  pendingAck.value = undefined
  latest.value = input
  saveUnconfirmed.value = false
  autosaveVisible.value = false
  if (!conflict.value) notice.value = '有未保存的修改'
}

async function closeUnavailableTask() {
  const unsaved = !!latest.value
  const id = task.value?.id
  const pending = finalRequest
  clearRealTask()
  void nextTick(() => taskMessage.value?.focus())
  if (!pending || !id || pending.session !== auth.sessionVersion) {
    loadError.value = '任务状态或权限已变更，无法继续评阅。' + (unsaved ? '未确认的修改可能未保存。' : '')
    return
  }

  // 提交生效也会收回阅读权限。先释放旧稿，回执落定后仅查询任务状态。
  const generation = loadGeneration
  const current = () => generation === loadGeneration && pending.session === auth.sessionVersion
  notice.value = '论文读取权限已结束，正在核对提交状态。'
  const acknowledged = await pending.receipt.then(() => true, () => false)
  if (!current()) return
  try {
    const rows = await listExpertTasks()
    if (!current()) return
    if (rows.some(row => row.id === id && row.status === 'SUBMITTED')) {
      notice.value = '评阅意见已提交，论文读取权限已结束。'
    } else loadError.value = '论文读取权限已结束，请返回任务列表核对提交结果。'
  } catch {
    if (!current()) return
    if (acknowledged) notice.value = '评阅意见已提交，暂时无法刷新任务状态。'
    else loadError.value = '暂时无法读取任务状态，请返回任务列表核对提交结果。'
  }
}

function closeIfDenied(err: unknown) {
  if (demoEnabled) return false
  if (apiErrorCode(err) !== 'STATE_TRANSITION_DENIED' && !isAccessDenied(err)) return false
  closeUnavailableTask()
  return true
}

function handleDraftError(err: unknown, submittedInput?: ReviewScoreInput) {
  if (closeIfDenied(err)) return true
  if (apiErrorCode(err) !== 'VERSION_CONFLICT') return false
  if (submittedInput) {
    latest.value = submittedInput
    pendingInput.value = null
  }
  conflict.value = true
  compared.value = null
  notice.value = '另一窗口已更新草稿，当前输入已保留。请核对服务器版本后再保存。'
  return true
}

function flushDraft(): Promise<boolean> {
  if (conflict.value) return Promise.resolve(false)
  if (flight) return flight
  const id = task.value?.id
  if (!id || !latest.value) return Promise.resolve(true)
  const generation = loadGeneration
  saving.value = true
  saveUnconfirmed.value = false
  notice.value = '正在保存草稿'
  flight = (async () => {
    try {
      while (latest.value && generation === loadGeneration) {
        // A timeout may hide a committed write. Replay that exact snapshot before newer edits.
        const input: ReviewScoreDraft = attempt ?? latest.value
        attempt = input
        if (service) {
          if (!hasAllScores(input)) {
            attempt = null
            notice.value = '演示模式需填完评分后才能保存'
            return false
          }
          await service.saveReviewDraft(input)
        } else {
          const receipt = await saveReviewDraft(id, input, revision)
          if (generation !== loadGeneration) return false
          if (receipt?.revision !== revision + 1) throw new Error('未收到有效的草稿保存回执')
          revision = receipt.revision
        }
        if (generation !== loadGeneration) return false
        attempt = null
        if (latest.value === input) latest.value = null
      }
      if (generation !== loadGeneration) return false
      showSaved()
      return true
    } catch (err) {
      if (generation === loadGeneration && !handleDraftError(err)) {
        const status = apiStatus(err)
        // A definite validation rejection did not commit. Retry the corrected form, not invalid input.
        if (status === 422) attempt = null
        saveUnconfirmed.value = status !== 422
        notice.value = saveUnconfirmed.value ? '保存未确认，输入已保留' : '草稿校验未通过，请修改后重试保存。'
      }
      return false
    }
  })().finally(() => {
    if (generation === loadGeneration) { saving.value = false; flight = null }
  })
  return flight
}

function onManualSave(input: ReviewScoreDraft) {
  if (formLocked.value) return
  if (!latest.value) latest.value = input
  void flushDraft()
}

async function compareDraft() {
  if (!task.value || !conflict.value) return
  const generation = loadGeneration
  try {
    const saved = await getReviewDraft(task.value.id)
    if (generation === loadGeneration) compared.value = saved
  } catch (err) {
    if (generation === loadGeneration && !closeIfDenied(err)) notice.value = '未能读取服务器草稿，请重试核对。'
  }
}

function resolveConflict(keepLocal: boolean) {
  if (!compared.value || !conflict.value) return
  const remote = unpackDraft(compared.value)
  attempt = null
  compared.value = null
  conflict.value = false
  if (keepLocal) void flushDraft()
  else {
    latest.value = null
    draft.value = remote
    formKey.value++
    notice.value = '已采用服务器草稿'
  }
}

const correctionPanel = ref<InstanceType<typeof RealCorrectionPanel>>()
const showOriginal = ref(false)
function beforeUnload(event: BeforeUnloadEvent) {
  if (latest.value || submitPending.value || correctionPanel.value?.dirty || correctionPanel.value?.pending) { event.preventDefault(); event.returnValue = '' }
}
onMounted(() => window.addEventListener('beforeunload', beforeUnload))
onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload))
async function guardLeave(signingOut = false) {
  if (submitPending.value) return false
  if (correctionPanel.value && !correctionPanel.value.canLeave()) return false
  if (await flushDraft()) return true
  return signingOut && window.confirm('草稿尚未保存。确定放弃本页未保存的修改并退出登录吗？')
}
onBeforeRouteLeave(to => guardLeave(to.path === '/login'))
onBeforeRouteUpdate((to, from) => to.query.task_id === from.query.task_id || guardLeave())

// 最终提交：二次确认对话框（防重复：提交中与提交后均无再次入口）。
const submitPending = ref(false)
const { paused, concealed, retry } = useReadingAccess(
  () => !demoEnabled && task.value?.status === 'IN_REVIEW' ? task.value : null,
  async ({ id }, signal, reason) => {
    const materials = await getMaterials(id, signal, reason)
    return materials.task_id === id && materials.files.some(file =>
      file.purpose === 'anonymous' && (!reviewFileId || file.file_id === reviewFileId))
  },
  closeUnavailableTask,
)
const submitDialog = ref<HTMLElement | null>(null)
const submitDialogOpener = ref<HTMLElement | null>(null)
const submitError = ref('')
const pendingInput = ref<ReviewScoreInput | null>(null)
const pendingAck = ref<CheckAck | undefined>()

async function requestSubmit(input: ReviewScoreInput, ack?: CheckAck) {
  if (locked.value || submitPending.value) return
  pendingInput.value = input
  pendingAck.value = ack
  submitError.value = ''
  if (document.activeElement instanceof HTMLElement) {
    submitDialogOpener.value = document.activeElement
  }
  await nextTick()
  submitDialog.value
    ?.querySelector<HTMLElement>('[data-action="cancel-submit-review"]')
    ?.focus()
}

function cancelSubmit() {
  if (submitPending.value) return
  pendingInput.value = null
  submitError.value = ''
  const opener = submitDialogOpener.value
  submitDialogOpener.value = null
  void nextTick(() => opener?.focus())
}

function handleSubmitKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    cancelSubmit()
    return
  }
  if (event.key !== 'Tab') return
  const focusable = Array.from(
    submitDialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [],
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

async function confirmSubmit() {
  const input = pendingInput.value
  const id = task.value?.id
  const generation = loadGeneration
  if (!input || !id || locked.value || submitPending.value) return
  submitPending.value = true
  submitError.value = ''
  try {
    if (!await flushDraft() || generation !== loadGeneration) {
      if (generation === loadGeneration) {
        submitPending.value = false
        pendingInput.value = null
      }
      return
    }
    if (service) await service.submitFinalReview(input)
    else {
      const signature = JSON.stringify([input, pendingAck.value, revision])
      if (submitKey?.signature !== signature) submitKey = { signature, key: crypto.randomUUID() }
      const receipt = submitFinalReview(id, input, pendingAck.value, revision, submitKey.key)
      finalRequest = { receipt, session: auth.sessionVersion }
      try {
        await receipt
        if (generation === loadGeneration) finalAcknowledged.value = true
      }
      finally { if (generation === loadGeneration) finalRequest = null }
    }
    if (generation !== loadGeneration) return
    const refreshGeneration = loadGeneration + (demoEnabled ? 0 : 1)
    await reloadCurrentTask()
    if (loadGeneration !== refreshGeneration || task.value?.id !== id) return
    pendingInput.value = null
    submitPending.value = false
    if (demoEnabled) notice.value = '最终意见已提交并锁定。'
  } catch (err) {
    if (generation === loadGeneration) {
      submitPending.value = false
      if (apiErrorCode(err) === 'CHECK_ACK_REQUIRED') {
        pendingInput.value = null
        pendingAck.value = undefined
        submitDialogOpener.value = null
        await nextTick()
        if (generation === loadGeneration) reviewForm.value?.requireRecheck()
        return
      }
      if (!handleDraftError(err, input)) submitError.value = err instanceof Error ? err.message : '最终提交失败，请稍后重试。'
    }
  }
}

// 暂存退出：评阅中任务返回任务列表（草稿已自动保存，退出不丢失）。
function exitToTasks() {
  void router.push('/expert/tasks')
}

// 申请更正：提交后只读视图的入口；原因必填。
const correctionOpen = ref(false)
const correctionReason = ref('')
const correctionPending = ref(false)
const correctionError = ref('')
const correctionDialog = ref<HTMLElement | null>(null)
const correctionDialogOpener = ref<HTMLElement | null>(null)

async function openCorrectionDialog() {
  correctionOpen.value = true
  correctionReason.value = ''
  correctionError.value = ''
  if (document.activeElement instanceof HTMLElement) {
    correctionDialogOpener.value = document.activeElement
  }
  await nextTick()
  correctionDialog.value
    ?.querySelector<HTMLElement>('[data-action="confirm-correction"]')
    ?.focus()
}

function cancelCorrection() {
  if (correctionPending.value) return
  correctionOpen.value = false
  correctionError.value = ''
  const opener = correctionDialogOpener.value
  correctionDialogOpener.value = null
  void nextTick(() => opener?.focus())
}

function handleCorrectionKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    cancelCorrection()
    return
  }
  if (event.key !== 'Tab') return
  const focusable = Array.from(
    correctionDialog.value?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), textarea',
    ) ?? [],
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

async function confirmCorrection() {
  if (!task.value || correctionPending.value) return
  correctionPending.value = true
  correctionError.value = ''
  try {
    if (demoEnabled && service) {
      await service.requestCorrection(task.value.id, correctionReason.value.trim())
      correctionOpen.value = false
      notice.value = '更正申请已提交，等待平台审批；原评阅版本仍保留。'
    } else {
      notice.value = '评阅更正申请尚未接入真实接口。'
    }
  } catch (err) {
    correctionError.value = err instanceof Error ? err.message : '更正申请提交失败。'
  } finally {
    correctionPending.value = false
  }
}
watch([() => route.query.task_id, () => auth.user?.id, () => auth.user?.tenantId, () => auth.user?.role, () => auth.sessionVersion], () => {
  finalAcknowledged.value = false
  if (!demoEnabled) void loadRealTask()
}, { immediate: true, flush: 'sync' })
</script>

<template>
  <PortalLayout
    :menu-items="demoEnabled ? portalMenus('expert', true) : []"
    active-path="/expert/review"
    context-label="专家端 · 双盲评阅"
    :user-name="useAuthStore().user?.displayName ?? '周明远教授'"
    :background-locked="Boolean(pendingInput) || Boolean(correctionOpen) || demoDialogOpen"
  >
    <div class="workspace-page">
      <ExpertDemoScenarioController
        v-if="ExpertDemoScenarioController"
        :enabled="demoEnabled"
        @changed="reloadWorkspaceProjection"
        @reset-dialog-change="demoDialogOpen = $event"
      />
      <PageHeader v-if="demoEnabled"
        eyebrow="PAGE-010 · REVIEW WORKSPACE"
        title="在线评阅"
        description="左侧阅读匿名论文，右侧填写六维评分与评语；逾期任务仍可保存与提交，提交后整页只读。"
      >
        <template #actions>
          <StatusTag v-if="task" :status="task.status" :overdue="overdue" />
        </template>
      </PageHeader>
      <header v-else class="review-heading">
        <RouterLink v-if="!loadError" to="/expert/tasks"><ArrowLeft aria-hidden="true" />返回我的任务</RouterLink>
        <h1>{{ task?.anonymousTitle || '在线评阅' }}</h1>
        <StatusTag v-if="task" :status="task.status" :overdue="overdue" />
        <p v-if="task && rule" class="review-meta">
          <span>匿名任务 <code>{{ task.anonymousId }}</code></span>
          <span data-review-rule>评审规则 {{ rule.version }} · {{ rule.dimensions.length }} 维 · {{ rule.dimensions.reduce((sum, item) => sum + item.max_score, 0) }} 分</span>
          <span v-if="task.dueAt" data-review-deadline>评阅截止 {{ task.dueAt }}（北京时间）</span>
        </p>
      </header>
      <p v-if="demoEnabled && task" class="task-context">{{ task.anonymousId }} · {{ task.anonymousTitle }}</p>
      <BlindRail v-if="demoEnabled"
        :audience="submitted ? '本人正式评阅意见' : '匿名版论文材料与本人评阅意见'"
        hidden-from="作者、导师身份、其他专家意见与论文原始版"
        :stage="!demoEnabled ? undefined : !task ? '未选择任务' : submitted ? '已提交 · 只读' : '评阅中'"
      />
      <p v-if="overdue && !submitted" class="overdue-warning" data-overdue-warning role="alert">
        {{ demoEnabled ? '本任务已逾期，逾期标记不会因保存或提交自动取消；请尽快完成评阅并提交。' : '本任务已超过评阅截止时间，仍可保存草稿或提交正式意见。' }}
      </p>
      <p v-if="demoEnabled && notice" class="notice" role="status">{{ notice }}</p>
      <Transition name="draft-version"><section v-if="conflict" id="review-conflict" tabindex="-1" class="draft-version" aria-label="核对草稿版本">
        <button type="button" data-action="compare-review-draft" @click="compareDraft">查看服务器草稿</button>
        <template v-if="compared">
          <p>服务器版本 {{ compared.revision }} · 请与下方当前输入逐项核对</p>
          <dl class="compared-draft">
            <template v-for="dimension in rule?.dimensions" :key="dimension.key">
              <dt>{{ dimension.label }}</dt><dd>{{ compared[dimension.key] ?? '待填' }}　{{ compared.evaluations?.[dimension.key] }}</dd>
            </template>
            <dt>评审结论</dt><dd>{{ compared.recommendation }}</dd>
            <dt>总体评价</dt><dd>{{ compared.overallComment }}</dd>
            <dt>主要优点</dt><dd>{{ compared.strengths }}</dd>
            <dt>主要问题</dt><dd>{{ compared.issues }}</dd>
            <dt>修改建议</dt><dd>{{ compared.revisionAdvice }}</dd>
          </dl>
          <button type="button" data-action="save-compared-review" @click="resolveConflict(true)">已核对，用当前输入保存</button>
          <button type="button" @click="resolveConflict(false)">放弃当前输入，采用服务器版本</button>
        </template>
      </section></Transition>
      <p v-if="loadError || (!demoEnabled && !task)" ref="taskMessage" tabindex="-1"
        :class="{ 'load-error': loadError }" :role="loadError ? 'alert' : 'status'">
        <span v-if="finalAcknowledged">评阅意见已提交。{{ loadError || '正在读取正式结果…' }}</span>
        <span v-else>{{ loadError || notice || '正在加载评阅任务…' }}</span>
        <button v-if="retryableLoad" type="button" data-action="retry-review-rules" @click="loadRealTask">重新加载</button>
        <RouterLink v-if="loadError" to="/expert/tasks">返回任务列表</RouterLink>
      </p>
      <p v-if="demoEnabled && autosaveVisible" class="autosave-indicator" data-autosave role="status">
        {{ demoEnabled ? '已自动保存草稿（本地演示存储）' : '草稿已保存至服务器' }}
      </p>

      <button v-if="correctionPanel?.editing" type="button" data-show-original
        :aria-expanded="showOriginal" @click="showOriginal = !showOriginal">
        {{ showOriginal ? '收起原评阅意见' : '查看原评阅意见' }}
      </button>
      <WorkspaceSplitter v-if="(demoEnabled || task) && (!correctionPanel?.editing || showOriginal)"
        :reading="!demoEnabled && task?.status === 'IN_REVIEW'" :submitted="!demoEnabled && submitted">
        <template #document>
          <AnonymousDocumentPane v-if="demoEnabled" :task="task" />
          <p v-else-if="paused" class="load-error" role="alert">
            暂时无法确认阅读权限，已暂停显示论文
            <button type="button" @click="retry">重新验证</button>
          </p>
          <RealAnonymousDocumentPane v-else-if="task?.status === 'IN_REVIEW'" :key="task.id" :task-id="task.id"
            :style="{ visibility: concealed ? 'hidden' : undefined }"
            @opened="reviewFileId = $event" @denied="closeUnavailableTask" />
          <p v-else-if="submitted" class="notice final-status" role="status">
            <span>正式意见已锁定，论文读取权限已结束</span>
            <a href="#review-corrections">{{ correctionPanel?.editing ? '返回更正' : '更正申请与记录' }}</a>
          </p>
        </template>
        <template #form>
          <ReviewFormPane ref="reviewForm"
            v-if="task && (demoEnabled || rule)"
            :key="`${task.id}:${formKey}`"
            :check-target="demoEnabled ? undefined : { kind: 'task', id: task.id }"
            :anonymous-id="demoEnabled ? undefined : task.anonymousId"
            @edited="edited"
            @check-error="closeIfDenied"
            :dimensions="demoEnabled ? undefined : rule?.dimensions"
            :locked="formLocked"
            :submitted="submitted"
            :saving="saving"
            :draft="draft"
            @save="onManualSave"
            @autosave="flushDraft"
            @submit="requestSubmit"
            @exit="exitToTasks"
          >
            <template v-if="!demoEnabled && !submitted" #status>
              <div class="save-state" role="status">
                <span class="jumps">
                  <a href="#review-document">返回论文</a>
                  <button type="button" @click="reviewForm?.jumpTo('scores')">评分</button>
                  <button type="button" data-jump-comment @click="reviewForm?.jumpTo('comment')">评语</button>
                </span>
                <a v-if="conflict" class="conflict-link" href="#review-conflict">{{ notice }} 核对版本</a>
                <span v-else-if="saveUnconfirmed" class="retry-save">
                  {{ notice }}
                  <button type="button" data-action="retry-draft" @click="flushDraft">重试保存</button>
                </span>
                <span v-else :class="{ saved: autosaveVisible }">{{ notice || (draft ? '已载入服务器草稿' : '输入后自动保存') }}</span>
              </div>
            </template>
          </ReviewFormPane>
        </template>
      </WorkspaceSplitter>

      <RealCorrectionPanel v-if="!demoEnabled && submitted && task" id="review-corrections" tabindex="-1"
        ref="correctionPanel" :key="task.id" mode="expert" :task-id="task.id" :dimensions="rule?.dimensions"
        @current-result="draft = $event" />

      <section v-if="demoEnabled && submitted && task" class="post-submit">
        <h3>提交完成</h3>
        <p>最终意见已提交并锁定，只能查看，不能再次编辑。如发现评分或评语有误，可申请更正；提交后原版本保留，更正需平台审批。</p>
        <button
          type="button"
          data-action="open-correction-dialog"
          :disabled="task.correctionPending"
          @click="openCorrectionDialog"
        >
          {{ task.correctionPending ? '更正申请处理中' : '申请更正' }}
        </button>
      </section>
    </div>

    <template #modal>
      <!-- 最终提交二次确认 -->
      <div v-if="pendingInput && !locked" class="dialog-backdrop">
        <section
          ref="submitDialog"
          class="action-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="submit-dialog-title"
          @keydown="handleSubmitKeydown"
        >
          <h2 id="submit-dialog-title">确认最终提交评阅意见？</h2>
          <div v-if="!demoEnabled && rule && task" class="submit-summary">
            <strong>{{ task.anonymousTitle }}</strong>
            <span>总分 {{ rule.dimensions.reduce((sum, d) => sum + pendingInput![d.key], 0) }} 分</span>
            <span>{{ pendingInput.recommendation?.trim() || '未填写评审建议' }}</span>
          </div>
          <p v-if="rule?.dimensions.some(d => pendingInput![d.key] === 0)" class="zero-notice">存在 0 分项，请确认没有遗漏评分</p>
          <p>
            请核对六项评分和评语。提交后评阅意见立即生效，无法直接编辑。
          </p>
          <p v-if="submitError" class="action-dialog__error" role="alert">{{ submitError }}</p>
          <footer>
            <button
              type="button"
              data-action="cancel-submit-review"
              :disabled="submitPending"
              @click="cancelSubmit"
            >
              取消
            </button>
            <button
              type="button"
              data-action="confirm-submit-review"
              :disabled="submitPending"
              @click="confirmSubmit"
            >
              {{ submitPending ? '正在提交…' : '确认最终提交' }}
            </button>
          </footer>
        </section>
      </div>

      <!-- 申请更正对话框（原因必填） -->
      <div v-if="correctionOpen" class="dialog-backdrop">
        <section
          ref="correctionDialog"
          class="action-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="correction-dialog-title"
          @keydown="handleCorrectionKeydown"
        >
          <h2 id="correction-dialog-title">申请更正</h2>
          <p>
            更正申请提交后进入平台审批，原评阅版本保留；批准后将生成新版本，已发布结果不会自动回滚（演示投影）。
          </p>
          <label class="reason-field">
            <span>更正原因（必填）</span>
            <textarea
              v-model="correctionReason"
              name="correctionReason"
              rows="4"
              placeholder="请说明需要更正的内容与依据"
            />
          </label>
          <p v-if="correctionError" class="action-dialog__error" role="alert">
            {{ correctionError }}
          </p>
          <footer>
            <button
              type="button"
              data-action="cancel-correction"
              :disabled="correctionPending"
              @click="cancelCorrection"
            >
              取消
            </button>
            <button
              type="button"
              data-action="confirm-correction"
              :disabled="correctionPending || !correctionReason.trim()"
              @click="confirmCorrection"
            >
              {{ correctionPending ? '正在提交…' : '提交更正申请' }}
            </button>
          </footer>
        </section>
      </div>
    </template>
  </PortalLayout>
</template>

<style scoped>
.workspace-page { display: grid; min-width: 0; gap: .875rem; }

/* 顶栏：返回、题名、状态，次行为匿名编号与期限 */
.review-heading { display: flex; align-items: center; flex-wrap: wrap; gap: .25rem 1rem; }
.review-heading h1 {
  flex: 1 1 16rem;
  min-width: 0;
  margin: 0;
  color: var(--color-text-strong);
  font-family: var(--font-display);
  font-size: 1.25rem;
  font-weight: 600;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.review-heading a { display: inline-flex; align-items: center; gap: .25rem; min-height: 2rem; color: var(--color-primary); font-size: .875rem; }
.review-heading a svg { width: 1rem; height: 1rem; }
.review-heading a:hover { color: var(--color-primary-active); text-decoration: underline; text-underline-offset: .25em; }
.review-meta {
  display: flex;
  flex-basis: 100%;
  flex-wrap: wrap;
  gap: .125rem 1.25rem;
  margin: 0;
  color: var(--color-text-secondary);
  font-size: .8125rem;
  font-variant-numeric: tabular-nums;
  line-height: 1.6;
}
.review-meta code { color: var(--color-text-strong); font-family: var(--font-data); font-weight: 600; }

/* 评阅栏的跳转与保存状态 */
.save-state {
  display: flex;
  flex: 1 1 100%;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: .125rem 1rem;
  min-width: 0;
  color: var(--color-text-secondary);
  font-size: .8125rem;
}
.jumps { display: flex; gap: .125rem; margin-left: -.5rem; }
.jumps :is(a, button) {
  display: inline-flex;
  align-items: center;
  min-height: 2rem;
  padding: 0 .5rem;
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  font-weight: 400;
  cursor: pointer;
  transition: background-color var(--duration-fast), color var(--duration-fast);
}
.jumps :is(a, button):hover { background: var(--color-surface-selected); color: var(--color-primary-active); }
.save-state .saved { color: var(--color-success); }
.save-state .retry-save,
.save-state .conflict-link { color: var(--color-warning); font-weight: 550; }
.save-state .conflict-link { text-decoration: underline; text-underline-offset: .2em; }
.retry-save button { min-height: 2rem; margin-left: .25rem; font-weight: 550; text-decoration: underline; text-underline-offset: .2em; cursor: pointer; }

.draft-version {
  display: grid;
  gap: .625rem;
  justify-items: start;
  padding: 1rem;
  border: 1px solid var(--color-status-warning-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text-body);
  font-size: .875rem;
  line-height: 1.6;
}
.draft-version p { margin: 0; }
.draft-version button {
  min-height: var(--control-height);
  padding: 0 .875rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-primary);
  font-weight: 550;
  cursor: pointer;
}
.draft-version button:hover { border-color: var(--color-border-hover); background: var(--color-primary-50); }
.compared-draft {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: .375rem 1rem;
  width: 100%;
  margin: 0;
  padding: .75rem .875rem;
  border-radius: var(--radius-sm);
  background: var(--color-paper);
}
.compared-draft dt { color: var(--color-text-secondary); }
.compared-draft dd { margin: 0; color: var(--color-text-primary); white-space: pre-wrap; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.draft-version-enter-active, .draft-version-leave-active { transition: opacity var(--duration-base) var(--ease-standard), transform var(--duration-base) var(--ease-standard); }
.draft-version-enter-from, .draft-version-leave-to { opacity: 0; transform: translateY(-3px); }
@media (prefers-reduced-motion: reduce) {
  .draft-version-enter-active, .draft-version-leave-active { transition: none; }
}

.overdue-warning,
.notice,
.load-error {
  margin: 0;
  padding: .625rem .875rem;
  border: 1px solid var(--color-status-success-border);
  border-radius: var(--radius-sm);
  background: var(--color-status-success-bg);
  color: var(--color-status-success-fg);
  font-size: .875rem;
  line-height: 1.6;
}
.overdue-warning { border-color: var(--color-status-warning-border); background: var(--color-status-warning-bg); color: var(--color-status-warning-fg); }
.load-error { border-color: var(--color-status-danger-border); background: var(--color-status-danger-bg); color: var(--color-status-danger-fg); }
.load-error, .final-status { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem 1rem; }
.final-status { justify-content: space-between; }
.load-error :is(button, a), .final-status a {
  padding-block: .25rem;
  color: var(--color-primary);
  font-weight: 550;
  text-decoration: underline;
  text-underline-offset: .2em;
  cursor: pointer;
}
.workspace-page > p[tabindex='-1']:not(.load-error) { margin: 0; color: var(--color-text-secondary); font-size: .875rem; }
[data-show-original] { justify-self: start; min-height: 2rem; color: var(--color-primary); font-size: .875rem; font-weight: 550; cursor: pointer; }
[data-show-original]:hover { text-decoration: underline; text-underline-offset: .25em; }

/* 更正入口与上方只读意见同一层级，组件本身仍由学校端和平台共用 */
#review-corrections { border-color: var(--color-border); border-radius: var(--radius-md); color: var(--color-text-body); font-size: .875rem; line-height: 1.6; }
#review-corrections :deep(> h2) { color: var(--color-text-strong); font-size: 1rem; }
#review-corrections :deep(.work-empty) { padding: 0; text-align: left; }
#review-corrections :deep([data-action='request-real-correction']) {
  min-height: var(--control-height);
  padding: 0 .875rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  font-weight: 550;
}
#review-corrections :deep([data-action='request-real-correction']:enabled:hover) { border-color: var(--color-border-hover); background: var(--color-primary-50); }

/* 仅演示模式 */
.task-context, .autosave-indicator { margin: 0; color: var(--color-text-secondary); font-size: .8125rem; }
.autosave-indicator { text-align: right; }
.post-submit {
  display: grid;
  gap: .5rem;
  padding: 1rem;
  border: 1px solid var(--color-status-success-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
}
.post-submit h3 { margin: 0; color: var(--color-text-strong); font-size: 1rem; font-weight: 600; }
.post-submit p { margin: 0; color: var(--color-text-body); font-size: .875rem; line-height: 1.65; }
.post-submit button {
  justify-self: start;
  min-height: var(--control-height);
  padding: 0 .875rem;
  border: 1px solid var(--color-primary);
  border-radius: var(--radius-sm);
  background: var(--color-primary);
  color: var(--color-text-inverse);
  font-size: .875rem;
  font-weight: 550;
  cursor: pointer;
}
.post-submit button:disabled { border-color: var(--color-border); background: var(--color-fill); color: var(--color-text-disabled); cursor: not-allowed; }

.dialog-backdrop {
  position: fixed;
  z-index: 70;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 1rem;
  background: var(--color-overlay);
}
.action-dialog {
  display: grid;
  width: min(30rem, 100%);
  min-width: 0;
  max-height: calc(100dvh - 2rem);
  overflow: auto;
  overflow-wrap: anywhere;
  gap: .875rem;
  padding: 1.25rem 1.5rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  box-shadow: var(--shadow-lg);
}
.action-dialog :is(h2, p) { margin: 0; }
.action-dialog h2 {
  color: var(--color-text-strong);
  font-size: 1.125rem;
  font-weight: 600;
  line-height: 1.5;
}
.action-dialog p {
  color: var(--color-text-body);
  font-size: .875rem;
  line-height: 1.65;
}
.action-dialog .action-dialog__error {
  padding: .5rem .75rem;
  border: 1px solid var(--color-status-danger-border);
  border-radius: var(--radius-sm);
  background: var(--color-status-danger-bg);
  color: var(--color-status-danger-fg);
}
.action-dialog footer {
  display: flex;
  flex-wrap: wrap;
  gap: .5rem;
  justify-content: flex-end;
  margin-top: .25rem;
}
.action-dialog button {
  min-height: var(--control-height);
  padding: 0 .875rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text-body);
  font-size: .875rem;
  font-weight: 550;
  cursor: pointer;
  transition: border-color var(--duration-fast), background-color var(--duration-fast);
}
.action-dialog button:enabled:hover { border-color: var(--color-border-hover); }

.submit-summary {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: baseline;
  gap: .375rem 1.25rem;
  padding: .75rem .875rem;
  border-radius: var(--radius-sm);
  background: var(--color-fill);
  color: var(--color-text-primary);
  font-size: .875rem;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
}
.submit-summary strong { grid-column: 1 / -1; color: var(--color-text-strong); font-size: .9375rem; font-weight: 600; }
.submit-summary span { font-weight: 550; }
.submit-summary span:first-of-type { color: var(--color-primary); font-size: 1rem; }
.action-dialog .zero-notice { color: var(--color-warning); font-weight: 550; }
.reason-field { display: grid; gap: .375rem; }
.reason-field span { color: var(--color-text-primary); font-size: .875rem; font-weight: 550; }
.reason-field textarea {
  width: 100%;
  padding: .625rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-paper);
  font-size: .875rem;
  line-height: 1.7;
  resize: vertical;
}
.reason-field textarea:focus-visible { border-color: var(--color-focus); outline-offset: 0; }
.action-dialog button:is([data-action='confirm-submit-review'], [data-action='confirm-correction']) {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--color-text-inverse);
}
.action-dialog button:is([data-action='confirm-submit-review'], [data-action='confirm-correction']):enabled:hover {
  border-color: var(--color-primary-hover);
  background: var(--color-primary-hover);
}

.action-dialog button:disabled {
  border-color: var(--color-border);
  background: var(--color-fill);
  color: var(--color-text-disabled);
  cursor: not-allowed;
}
@media (max-width: 640px) {
  .action-dialog { padding: 1rem; }
  .action-dialog footer button { flex: 1 1 auto; min-height: var(--control-height-touch); }
  /* 返回与状态占一行，题名另起一行 */
  .review-heading { gap: .125rem .75rem; }
  .review-heading h1 { order: 1; flex-basis: 100%; font-size: 1.125rem; }
  .review-heading .review-meta { order: 2; }
  .review-heading a { min-height: 2.5rem; margin-right: auto; }
  .jumps :is(a, button), .retry-save button { min-height: 2.5rem; }
  .draft-version button { width: 100%; min-height: var(--control-height-touch); }
}
</style>
