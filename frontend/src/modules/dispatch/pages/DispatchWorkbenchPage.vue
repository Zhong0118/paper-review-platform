<script setup lang="ts">
import ExtensionPanel from '../components/ExtensionPanel.vue'
import DispatchQueueTable from '../components/DispatchQueueTable.vue'
import DispatchRulesDialog from '../components/DispatchRulesDialog.vue'
import QueueToolbar from '@/components/app/QueueToolbar.vue'
import { useTimeScope } from '@/composables/useTimeScope'
import { useOperationsDashboard } from '@/composables/useOperationsDashboard'
import type { StatusFilter } from '@/api/dashboard'
import { getDisciplines } from '@/api/catalogs'
import { isConflict, isUnconfirmedWrite } from '@/api/errors'
import TaskProgressSummary from '@/modules/school/components/TaskProgressSummary.vue'
import { computed, defineAsyncComponent, inject, nextTick, onMounted, onUnmounted, ref, watch, onBeforeUnmount } from 'vue'
import { routerKey } from 'vue-router'

import BlindRail from '@/components/app/BlindRail.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import { useScenarioService } from '@/demo/serviceProvider'
import type { DispatchCandidate, DispatchQueueItem, DispatchRule } from '@/api/dispatch'
import { assignExpert, candidateUnavailableReason, dispatchCandidates, dispatchQueue, reassignExpert } from '@/api/dispatch'
import type { DispatchThesisSeed, ExpertTaskSummary, OperationsQueue } from '@/demo/types'
import { isDueSoon } from '@/modules/expert-management/services/platformOperationService'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'

import CandidateExpertTable, { type ExpertCandidate } from '../components/CandidateExpertTable.vue'
import DispatchDetailPanel from '../components/DispatchDetailPanel.vue'
import FeeRuleSnapshot from '../components/FeeRuleSnapshot.vue'
import OperationsQueueTable from '../components/OperationsQueueTable.vue'
import type { ExpertMatchCandidate } from '@/demo/types'

type ConfirmationKind = 'ASSIGN' | 'REASSIGN' | 'REMIND' | 'EXTEND'

const timeScope = useTimeScope()
const dashboard = useOperationsDashboard(true, timeScope)
const demoEnabled = import.meta.env.VITE_DEMO_MODE === 'true'
const router = inject(routerKey, undefined)
const paperTarget = computed(() => {
  const id = demoEnabled ? undefined : router?.currentRoute.value.query.thesis
  return id === undefined ? null : typeof id === 'string' ? id : ''
})
const expertTarget = computed(() => {
  const id = demoEnabled ? undefined : router?.currentRoute.value.query.expert
  // 缺省才展示全部。空值、重复参数都不能意外扩大候选范围。
  return id === undefined ? null : typeof id === 'string' ? id : ''
})
const PlatformDemoScenarioController = demoEnabled
  ? defineAsyncComponent(() => import('../components/PlatformDemoScenarioController.vue'))
  : null
const service = demoEnabled ? useScenarioService() : null
const authStore = useAuthStore()
const demoDialogOpen = ref(false)

const queues = ref<{ key: OperationsQueue; label: string; count: number }[]>([])
const activeQueue = ref<OperationsQueue>('PENDING_ASSIGNMENT')
const dispatchTheses = ref<DispatchThesisSeed[]>([])
const selectedThesisId = ref('')
const matches = ref<ExpertMatchCandidate[]>([])
const liveCandidates = ref<DispatchCandidate[]>([])
const candidateSearch = ref('')
const showRules = ref(false)
const rulesButton = ref<HTMLButtonElement>()
const showExtensions = ref(false)
const extensionPanel = ref<InstanceType<typeof ExtensionPanel>>()
const extensionFocus = ref<string>()
const pendingExtensions = ref<number | null>(null)
const liveQueue = ref<DispatchQueueItem[]>([])
const search = ref('')
const followOptions = { ready: '首次待派', waiting: '等待推送', reassign: '待重新派单', overdue: '已逾期', extension: '延期待审' }
const follow = ref<keyof typeof followOptions | ''>('')
const filtering = computed(() => !!(search.value.trim() || follow.value))
const filteredQueue = computed(() => {
  const term = search.value.trim().toLowerCase()
  const readOnly = dashboard.status.value === 'SUBMITTED'
  return liveQueue.value
    .map(item => ({
      ...item,
      assignable: !readOnly && !item.matching?.waiting && item.allowed_actions.includes('ASSIGN_EXPERT'),
      replacement: !readOnly && !item.matching?.waiting && item.allowed_actions.includes('REASSIGN_EXPERT') ? item.reassignable_task : null,
    }))
    .filter(item => {
      if (follow.value === 'ready' && (!item.assignable || item.needs_reassignment)) return false
      if (follow.value === 'waiting' && !item.matching?.waiting) return false
      if (follow.value === 'reassign' && !item.needs_reassignment) return false
      if (follow.value === 'overdue' && !item.tasks?.some(task => task.deadline?.overdue)) return false
      if (follow.value === 'extension' && !item.pending_extension) return false
      return !term || [item.title, item.thesis_id, item.student_name, item.discipline_code].join(' ').toLowerCase().includes(term)
    })
})
const liveSelected = computed(() => filteredQueue.value.find(item => item.thesis_id === selectedThesisId.value))
const selectedReplacement = computed(() => liveSelected.value?.replacement)
const selectedExpertIds = ref<string[]>([])
const assigned = ref(false)
const actionPending = ref(false)
const unconfirmed = ref<{
  thesisId: string; taskId: string | null; expertId: string
  subject: string; signature: string; key: string
}>()
const feedback = ref('')
const listError = ref('')
const actionError = ref('')
const loading = ref(true)
let candidateRequest = 0
const candidatesLoading = ref(false)
const candidateResultReady = ref(false)
const staleQueue = ref(false)
const isMobile = ref(false)
const returnedPaper = computed(() => isMobile.value && paperTarget.value === selectedThesisId.value ? liveSelected.value : undefined)
const disciplines = ref(new Map<string, string>())
const catalogError = ref(false)

async function loadDisciplines() {
  catalogError.value = false
  try {
    const items = await getDisciplines()
    disciplines.value = new Map(items.map(item => [item.code, item.name]))
  } catch {
    catalogError.value = true
  }
}

function disciplineLabel(code: string) {
  const name = disciplines.value.get(code)
  return name ? `${name}（${code}）` : code
}

const selectedThesis = computed(
  () => dispatchTheses.value.find((thesis) => thesis.id === selectedThesisId.value) ?? null,
)

const queueLabels: Record<OperationsQueue, string> = {
  PENDING_ASSIGNMENT: '待匹配',
  PENDING_ACCEPTANCE: '专家待接受',
  IN_REVIEW: '评阅中',
  DUE_SOON: '即将逾期',
  OVERDUE: '已逾期',
  PENDING_REASSIGNMENT: '已拒绝待改派',
  PENDING_SUPPLEMENT: '邀请超时',
  CORRECTION_PENDING: '更正处理中',
  SETTLEMENT_PENDING: '待结算',
  COMPLETED: '已完成',
}

const queueOrder: OperationsQueue[] = [
  'PENDING_ASSIGNMENT',
  'PENDING_ACCEPTANCE',
  'IN_REVIEW',
  'DUE_SOON',
  'OVERDUE',
  'PENDING_REASSIGNMENT',
  'PENDING_SUPPLEMENT',
  'CORRECTION_PENDING',
  'SETTLEMENT_PENDING',
  'COMPLETED',
]

function aliasFor(index: number) {
  return `E-${String(index + 1).padStart(3, '0')}`
}

const candidateRows = computed<ExpertCandidate[]>(() => {
  if (demoEnabled) return matches.value.map((row, index) => ({
    ...row, alias: aliasFor(index),
    rowType: row.conflictHit ? 'conflicted' : row.activeTasks >= 3 ? 'secondary' : 'eligible',
  }))
  return liveCandidates.value.map((row, index) => {
    const reason = candidateUnavailableReason(row) ||
      (row.expert_id === selectedReplacement.value?.expert_id ? '当前任务专家' : '')
    return {
      id: row.expert_id,
      alias: row.username || aliasFor(index),
      name: row.display_name || row.username || '',
      unit: row.unit ?? '',
      title: row.title ?? '',
      province: row.province_name,
      supervisors: [row.doctoral_supervisor && '博导', row.masters_supervisor && '硕导'].filter(Boolean).join('、'),
      alerts: row.profile_alerts,
      secondary: row.secondary_disciplines,
      secondaryMatches: row.secondary_matches,
      directionKeywords: row.direction_keyword_matches,
      discipline: { code: row.discipline_codes.join('、'), name: row.discipline_codes.map(disciplineLabel).join('、') },
      fields: row.research_directions ?? [],
      keywordHits: row.match_reasons?.filter(hit => hit.kind === 'keyword').map(hit => hit.tag) ?? [],
      rowType: reason ? 'conflicted' : 'eligible',
      conflictHit: Boolean(reason),
      conflictReason: reason,
      exclusionReasons: row.unavailable_reasons,
      workload: row.workload,
      matchScore: row.match_score,
      matchReasons: row.match_reasons,
      matchRuleVersion: row.match_rule_version,
      matchReason: reason || (selectedReplacement.value ? '可改派' : '可派'),
    }
  })
})
const scopedCandidates = computed(() => {
  if (expertTarget.value !== null) return candidateRows.value.filter(row => row.id === expertTarget.value)
  const term = candidateSearch.value.trim().toLowerCase()
  if (!term) return candidateRows.value
  return candidateRows.value.filter(row => [row.name, row.alias, row.unit, row.title, row.province, row.supervisors,
    ...row.fields, ...(row.secondary ?? []), ...row.keywordHits].some(value => value?.toLowerCase().includes(term)))
})
const availableCount = computed(() => scopedCandidates.value.filter(row => !row.conflictHit).length)
const targetUnavailable = computed(() => expertTarget.value !== null && candidateResultReady.value &&
  (!scopedCandidates.value.length || scopedCandidates.value[0]?.conflictHit))
const selectedCandidate = computed(() => liveCandidates.value.find(row => row.expert_id === selectedExpertIds.value[0]))

function candidateAllows(action: 'ASSIGN_EXPERT' | 'REASSIGN_EXPERT') {
  const expert = selectedExpert.value
  return !loading.value && !candidatesLoading.value && !actionPending.value &&
    selectedExpertIds.value.length === 1 && expert && !expert.conflictHit &&
    (selectedCandidate.value?.allowed_actions?.includes(action) ?? true)
}
const canReassign = computed(() => Boolean(selectedReplacement.value && candidateAllows('REASSIGN_EXPERT')))
const canAssign = computed(() => {
  if (assigned.value || actionPending.value) return false
  if (!demoEnabled) return liveSelected.value?.assignable && candidateAllows('ASSIGN_EXPERT')
  return selectedThesis.value?.status === 'PENDING_DISPATCH' && selectedExpertIds.value.length > 0
})

const selectedExpert = computed(() =>
  scopedCandidates.value.find((candidate) => candidate.id === selectedExpertIds.value[0]),
)
const selectedName = computed(() => {
  const name = selectedExpert.value?.name
  const account = selectedCandidate.value?.username
  return name && account && name !== account ? `${name} · ${account}` : name || account
})
const selectedDetails = computed(() =>
  [selectedName.value, selectedExpert.value?.unit, selectedExpert.value?.title].filter(Boolean).join(' · '))

const rejectedTasks = computed(() =>
  tasks.value.filter((task) => task.status === 'REJECTED'),
)

const tasks = ref<ExpertTaskSummary[]>([])

const isBusyQueue = computed(() =>
  ['PENDING_ACCEPTANCE', 'IN_REVIEW', 'DUE_SOON', 'OVERDUE'].includes(activeQueue.value),
)

const activeQueueTasks = computed(() => {
  switch (activeQueue.value) {
    case 'PENDING_ACCEPTANCE':
      return tasks.value.filter((task) => task.status === 'INVITED')
    case 'IN_REVIEW':
      // 评阅中：非逾期、非临期（临期与逾期任务各自进入专属队列，避免重复展示）
      return tasks.value.filter(
        (task) => task.status === 'IN_REVIEW' && !task.overdue && !isDueSoon(task),
      )
    case 'DUE_SOON':
      // 临期：评阅中且 ≤3 天内到期（与平台队列计数同一判定）
      return tasks.value.filter(
        (task) => task.status === 'IN_REVIEW' && !task.overdue && isDueSoon(task),
      )
    case 'OVERDUE':
      // 逾期：overdue 是时限布尔属性，不是独立状态
      return tasks.value.filter((task) => task.status === 'IN_REVIEW' && task.overdue)
    case 'PENDING_REASSIGNMENT':
      return rejectedTasks.value
    default:
      return []
  }
})

function queueToThesisStatus(queue: OperationsQueue): DispatchThesisSeed['status'] | null {
  if (queue === 'PENDING_ASSIGNMENT') return 'PENDING_DISPATCH'
  if (queue === 'COMPLETED') return 'COMPLETED'
  return null
}

async function refreshQueueCounts() {
  if (!service) return
  const counts = await service.listOperationsQueues()
  queues.value = queueOrder.map((key) => ({ key, label: queueLabels[key], count: counts[key] }))
}

async function refreshDispatchTheses() {
  if (!service) return
  dispatchTheses.value = await service.listDispatchTheses()
  if (
    selectedThesisId.value &&
    !dispatchTheses.value.some((thesis) => thesis.id === selectedThesisId.value)
  ) {
    selectedThesisId.value = ''
  }
}

async function refreshTasks() {
  if (!service) return
  tasks.value = await service.listExpertTasks()
}

let listGeneration = 0
const refreshDue = ref(false)
let waitTimer: number | undefined

// Only the server can release a paper. Wake once for the earliest deadline, even with a skewed client clock.
function scheduleWaitRefresh(queue: DispatchQueueItem[], asOf: string) {
  const now = Date.parse(asOf)
  if (!Number.isFinite(now)) return
  let delay = Infinity
  for (const { matching } of queue) {
    if (!matching?.waiting || !matching.ready_at) continue
    const remaining = Date.parse(matching.ready_at) - now
    if (remaining >= 0) delay = Math.min(delay, remaining)
  }
  if (Number.isFinite(delay)) waitTimer = window.setTimeout(() => { refreshDue.value = true }, delay + 50)
}

async function loadWorkbench(refreshMetrics = true, successMessage = '', retryThesisId = '') {
  window.clearTimeout(waitTimer)
  refreshDue.value = false
  const request = ++listGeneration
  loading.value = true
  listError.value = ''
  feedback.value = successMessage
  actionError.value = ''
  try {
    if (!demoEnabled) {
      if (refreshMetrics) void dashboard.load()
      dashboard.resetList()
      liveQueue.value = []
      void selectThesis('')
      const [scope, report] = timeScope.request()
      let listAsOf = ''
      const queue = await dispatchQueue(scope, meta => { report(meta); listAsOf = meta.asOf }, dashboard.status.value,
        count => { if (request === listGeneration) pendingExtensions.value = count })
      if (request !== listGeneration) return
      const attempt = unconfirmed.value
      if (attempt) {
        let paper = queue.find(row => row.thesis_id === attempt.thesisId)
        // A new invitation can move a paper out of the current status filter.
        if (!paper && (dashboard.status.value !== 'ALL' || scope === 'past_year')) {
          paper = (await dispatchQueue('all')).find(row => row.thesis_id === attempt.thesisId)
          if (request !== listGeneration) return
        }
        const task = paper?.reassignable_task
        if (task && task.id !== attempt.taskId && task.expert_id === attempt.expertId) {
          feedback.value = `已核对当前任务 · ${attempt.subject} · 无需重复派单`
          unconfirmed.value = undefined
        }
      }
      dashboard.receiveList(['ALL', 'WAITING'].includes(dashboard.status.value) ? queue.length : queue.reduce((n, row) => n + (row.tasks?.length ?? 0), 0), listAsOf)
      // Keep the preselected paper in view without changing order within a group.
      const priority = (item: DispatchQueueItem) => item.allowed_actions.includes('ASSIGN_EXPERT') ? 0
        : item.allowed_actions.includes('REASSIGN_EXPERT') && item.reassignable_task ? 1 : 2
      liveQueue.value = [...queue].sort((a, b) => priority(a) - priority(b))
      scheduleWaitRefresh(queue, listAsOf)
      loading.value = false
      const targetId = retryThesisId || attempt?.thesisId || paperTarget.value
      const first = targetId != null
        ? filteredQueue.value.find(row => row.thesis_id === targetId && (row.assignable || row.replacement))
        : filteredQueue.value.find(row => row.assignable) ?? filteredQueue.value.find(row => row.replacement)
      if (first) await selectThesis(first.thesis_id)
      return
    }
    if (!service) return
    await Promise.all([refreshQueueCounts(), refreshDispatchTheses(), refreshTasks()])
    if (
      selectedThesisId.value &&
      !dispatchTheses.value.some((thesis) => thesis.id === selectedThesisId.value)
    ) {
      selectedThesisId.value = ''
    }
    if (!selectedThesisId.value) {
      const pending = dispatchTheses.value.find(
        (thesis) => thesis.status === 'PENDING_DISPATCH',
      )
      const withRejectedTask = dispatchTheses.value.find((thesis) =>
        tasks.value.some(
          (task) => task.thesisId === thesis.id && task.status === 'REJECTED',
        ),
      )
      selectedThesisId.value = pending?.id ?? withRejectedTask?.id ?? ''
    }
    if (selectedThesisId.value) await selectThesis(selectedThesisId.value, true)
  } catch (error) {
    if (request !== listGeneration) return
    listError.value = error instanceof Error ? error.message : '加载失败，请重试。'
  } finally {
    if (request === listGeneration) loading.value = false
  }
}

async function selectThesis(thesisId: string, silent = false) {
  if (!demoEnabled && confirmation.value && !actionPending.value) void closeConfirmation()
  selectedThesisId.value = thesisId
  candidateSearch.value = ''
  selectedExpertIds.value = []
  if (!silent) assigned.value = false
  matches.value = []
  liveCandidates.value = []
  candidateResultReady.value = false
  staleQueue.value = false
  const request = ++candidateRequest
  if (!thesisId) {
    candidatesLoading.value = false
    actionError.value = ''
    return
  }
  if (!demoEnabled) {
    candidatesLoading.value = true
    actionError.value = ''
    try {
      const rows = await dispatchCandidates(thesisId)
      if (request !== candidateRequest) return
      if (rows.some(row => row.thesis_version !== liveSelected.value?.thesis_version ||
        row.matching_version !== liveSelected.value?.matching?.version)) {
        staleQueue.value = true
        actionError.value = '论文或匹配设置已变更，请刷新队列后重新核对'
        return
      }
      liveCandidates.value = rows
      candidateResultReady.value = true
    } catch (error) {
      if (request === candidateRequest) actionError.value = error instanceof Error && error.message ? error.message : '候选专家加载失败'
    } finally {
      if (request === candidateRequest) candidatesLoading.value = false
    }
    return
  }
  if (!service) return
  const rows = await service.listExpertMatches(thesisId)
  if (request === candidateRequest) matches.value = rows
}

const confirmation = ref<{ kind: ConfirmationKind; taskId: string | null } | null>(null)
const reassignExpertId = ref('')
const reason = ref('')
const extendDays = ref(7)
const confirmDialog = ref<HTMLElement>()
const overlayOpener = ref<HTMLElement | null>(null)
const workbenchRoot = ref<HTMLElement>()
const candidateHeading = ref<HTMLElement>()

async function openWorkbench() {
  const target = paperTarget.value
  await loadWorkbench()
  if (!target || target !== selectedThesisId.value || target !== paperTarget.value) return
  await nextTick()
  if (returnedPaper.value) {
    candidateHeading.value?.focus({ preventScroll: true })
    candidateHeading.value?.scrollIntoView?.({ block: 'start' })
  } else {
    workbenchRoot.value?.querySelector('[data-thesis-id][aria-pressed=true]')?.scrollIntoView?.({ block: 'nearest' })
  }
}

watch(paperTarget, id => {
  if (id !== null && router?.currentRoute.value.path === '/platform/dispatch') void openWorkbench()
})
watch([expertTarget, candidateSearch], ([target], [previous]) => {
  if (target === previous && selectedExpert.value) return
  selectedExpertIds.value = []
  if (confirmation.value) void closeConfirmation()
})

function clearCandidate() {
  const choice = workbenchRoot.value?.querySelector<HTMLInputElement>('.candidate-section input[type=radio]:checked')
  selectedExpertIds.value = []
  choice?.focus()
}

async function clearExpertTarget() {
  if (!router) return
  await router.replace({ query: { ...router.currentRoute.value.query, expert: undefined, thesis: undefined } })
  await nextTick()
  candidateHeading.value?.focus()
}

async function choosePaper(id: string) {
  if (router && paperTarget.value !== null && paperTarget.value !== id) {
    void router.replace({ query: { ...router.currentRoute.value.query, thesis: undefined } })
  }
  const loaded = selectThesis(id)
  if (!isMobile.value) return
  await nextTick()
  const heading = candidateHeading.value
  if (!heading) return
  heading.focus({ preventScroll: true })
  heading.scrollIntoView({ block: 'start' })
  // 加载提示很短，列表出现前页面可能还不能滚到标题。
  await loaded
  await nextTick()
  if (isMobile.value && selectedThesisId.value === id && document.activeElement === heading) {
    heading.scrollIntoView({ block: 'start' })
  }
}

async function returnToPaper() {
  if (returnedPaper.value && router) {
    await router.replace({ query: { ...router.currentRoute.value.query, thesis: undefined } })
    await nextTick()
  }
  workbenchRoot.value?.querySelector<HTMLElement>('[data-thesis-id][aria-pressed=true]')?.focus()
}

function retryCandidates() {
  if (!isMobile.value) candidateHeading.value?.focus({ preventScroll: true })
  void choosePaper(selectedThesisId.value)
}

async function reviewExtension(taskId: string) {
  void selectThesis('')
  extensionFocus.value = taskId
  showExtensions.value = true
  await nextTick()
  const panel = workbenchRoot.value?.querySelector<HTMLElement>('[data-extension-panel]')
  panel?.focus({ preventScroll: true })
  panel?.scrollIntoView?.({ block: 'start' })
}

function refreshWorkbench() {
  void extensionPanel.value?.load()
  void loadWorkbench()
}

async function closeRules(refresh: boolean, saved?: DispatchRule) {
  showRules.value = false
  if (refresh) {
    const message = saved ? `已更新匹配设置 · ${saved.discipline_name}（${saved.discipline_code}）` : ''
    void loadWorkbench(true, message, selectedThesisId.value)
  }
  await nextTick()
  rulesButton.value?.focus()
}

function rememberOverlayOpener() {
  if (document.activeElement instanceof HTMLElement) {
    overlayOpener.value = document.activeElement
  }
}

async function restoreOverlayOpener() {
  await nextTick()
  await nextTick()
  const target = overlayOpener.value?.isConnected
    ? overlayOpener.value
    : workbenchRoot.value?.querySelector<HTMLElement>('[data-thesis-id][aria-pressed=true], [data-thesis-row] button')
      ?? workbenchRoot.value?.querySelector<HTMLElement>('input[type=search]')
  target?.focus()
  overlayOpener.value = null
}

async function openConfirmation(kind: ConfirmationKind, taskId: string | null) {
  if (actionPending.value) return
  rememberOverlayOpener()
  reassignExpertId.value = !demoEnabled && kind === 'REASSIGN' ? selectedExpertIds.value[0] ?? '' : ''
  reason.value = ''
  extendDays.value = 7
  confirmation.value = { kind, taskId }
  await nextTick()
  confirmDialog.value?.querySelector<HTMLButtonElement>('[data-action="cancel-confirmation"]')?.focus()
}

async function closeConfirmation() {
  if (actionPending.value) return
  confirmation.value = null
  reassignExpertId.value = ''
  reason.value = ''
  await restoreOverlayOpener()
}

function handleConfirmationKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    void closeConfirmation()
    return
  }
  if (event.key !== 'Tab') return
  const focusable = Array.from(
    confirmDialog.value?.querySelectorAll<HTMLElement>('select, input, textarea, button:not(:disabled)') ??
      [],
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

async function confirmAction() {
  const current = confirmation.value
  if (!current || actionPending.value) return
  if (!demoEnabled && current.kind === 'ASSIGN' && !canAssign.value) return
  if (current.kind === 'REASSIGN') {
    if (!reassignExpertId.value || (demoEnabled && !reason.value.trim())) return
    if (!demoEnabled && (!canReassign.value || current.taskId !== selectedReplacement.value?.id || reassignExpertId.value !== selectedExpert.value?.id)) return
  }
  actionPending.value = true
  feedback.value = ''
  const identity = timeScope.identity.value
  const thesisId = selectedThesisId.value
  const expertId = selectedExpertIds.value[0]
  const candidate = selectedCandidate.value
  const subject = liveSelected.value ? `《${liveSelected.value.title}》 · ${selectedName.value}` : ''
  // Reassignment targets the old task. Only first assignment sends a thesis version.
  const signature = JSON.stringify([thesisId, current.taskId, expertId, candidate?.candidate_version, candidate?.matching_version,
    current.kind === 'ASSIGN' ? candidate?.thesis_version : null])
  let key = ''
  try {
    if (!demoEnabled) key = unconfirmed.value?.signature === signature ? unconfirmed.value.key : crypto.randomUUID()
    const options = { idempotencyKey: key, handlesConflict: true, handlesUnconfirmedWrite: true }
    let message = ''
    if (current.kind === 'ASSIGN') {
      if (!thesisId || !expertId || (demoEnabled && !selectedThesis.value)) return
      if (!demoEnabled) {
        if (!candidate) return
        await assignExpert(thesisId, candidate, options)
      } else if (service) {
        await service.assignExpertToThesis(thesisId, expertId)
      }
      if (identity === timeScope.identity.value) assigned.value = true
      message = demoEnabled ? '已生成 1 个评审任务，论文进入「专家待接受」队列。' : `已生成 1 个评审任务 · ${subject} · 等待接单`
    } else if (current.kind === 'REASSIGN' && current.taskId && !demoEnabled) {
      await reassignExpert(current.taskId, expertId, options, candidate?.candidate_version,
        ...(candidate?.matching_version === undefined ? [] : [candidate.matching_version]))
      message = `已取消旧任务并邀请替代专家 · ${subject} · 历史记录保留`
    } else if (current.kind === 'REASSIGN' && current.taskId && service) {
      await service.reassignExpertTask(
        current.taskId,
        reassignExpertId.value,
        reason.value.trim(),
      )
      message = `已改派（原因：${reason.value.trim()}），新任务等待专家接单。`
    } else if (current.kind === 'REMIND' && current.taskId && service) {
      await service.remindExpertTask(current.taskId)
      message = '已发送催审提醒（演示投影）。'
    } else if (current.kind === 'EXTEND' && current.taskId && service) {
      await service.extendExpertTask(current.taskId, extendDays.value)
      message = `已延期 ${extendDays.value} 天。`
    }
    confirmation.value = null
    if (identity !== timeScope.identity.value) return
    unconfirmed.value = undefined
    if (!demoEnabled && current.kind === 'REASSIGN') void extensionPanel.value?.load()
    await loadWorkbench(true, message)
  } catch (error) {
    confirmation.value = null
    if (identity !== timeScope.identity.value) return
    if (key && isUnconfirmedWrite(error)) {
      unconfirmed.value = { thesisId, taskId: current.taskId, expertId, subject, signature, key }
      if (current.taskId) void extensionPanel.value?.load()
      await loadWorkbench(true, '', thesisId)
      return
    }
    unconfirmed.value = undefined
    actionError.value = error instanceof Error ? `${error.message}，本次操作未执行。` : '操作未完成，请重试。'
    if (!demoEnabled && isConflict(error)) {
      void extensionPanel.value?.load()
      await loadWorkbench(true, '', thesisId)
      if (!actionError.value && !listError.value) {
        actionError.value = '论文、专家档案或匹配设置已变化，本次操作未执行，请重新选择并确认'
      }
    } else if (error instanceof Error && 'code' in error && String((error as { code: unknown }).code) === 'STATE_CONFLICT') {
      await loadWorkbench()
      feedback.value = '论文状态已更新，本次操作未执行。'
    } else {
      feedback.value = ''
    }
  } finally {
    actionPending.value = false
    if (!confirmation.value) await restoreOverlayOpener()
  }
}

function queueThesisRows() {
  return dispatchTheses.value.filter(
    (thesis) => thesis.status === queueToThesisStatus(activeQueue.value),
  )
}

onMounted(() => {
  updateMobileFlag()
  window.addEventListener('resize', updateMobileFlag)
  if (!demoEnabled) void loadDisciplines()
  void openWorkbench()
})

function updateMobileFlag() {
  isMobile.value = (typeof window !== 'undefined' ? window.innerWidth : 0) <= 900
}

onUnmounted(() => {
  ++candidateRequest
  window.removeEventListener('resize', updateMobileFlag)
})
watch([search, follow], () => {
  if (!liveSelected.value) void selectThesis('')
})
watch([timeScope.scope, timeScope.identity], ([, identity], [, oldIdentity]) => {
  if (demoEnabled) return
  if (identity !== oldIdentity) {
    unconfirmed.value = undefined
    showRules.value = false
    showExtensions.value = false
    pendingExtensions.value = null
    search.value = follow.value = ''
  }
  if (authStore.user) void loadWorkbench()
})
function showStatus(status: StatusFilter) {
  if (status === dashboard.status.value) void loadWorkbench(false)
  else void dashboard.drill(status)
}
watch(dashboard.status, status => {
  if (demoEnabled) return
  if (status === 'SUBMITTED') follow.value = ''
  void loadWorkbench(false)
})
watch(() => refreshDue.value && !loading.value && !actionPending.value && !candidatesLoading.value &&
  !confirmation.value && !showRules.value && !showExtensions.value && !selectedExpertIds.value.length &&
  !unconfirmed.value && !actionError.value, idle => {
  if (idle) void loadWorkbench(false, feedback.value, selectedThesisId.value)
})
onBeforeUnmount(() => {
  window.clearTimeout(waitTimer)
  listGeneration++
  candidateRequest++
})
</script>

<template>
  <PortalLayout
    :menu-items="portalMenus('platform_reviewer', demoEnabled)"
    active-path="/platform/dispatch"
    context-label="平台端 · 派审运营"
    :user-name="authStore.user?.displayName ?? '陈岚'"
    :background-locked="Boolean(confirmation) || demoDialogOpen || showRules"
  >
    <div ref="workbenchRoot" class="dispatch-page" :class="{ live: !demoEnabled }">
      <PlatformDemoScenarioController
        v-if="PlatformDemoScenarioController"
        :enabled="demoEnabled"
        @changed="loadWorkbench()"
        @reset-dialog-change="demoDialogOpen = $event"
      />
      <PageHeader v-if="demoEnabled"
        eyebrow="PAGE-007 · REVIEW OPERATIONS"
        title="送审运营台"
        description="按运营队列管理待派单、接单、评阅、逾期、改派与补审；候选排序可解释，最终由运营人工确认。"
      />
      <QueueToolbar v-else v-model="search" title="送审运营台" search-label="搜索派单论文"
        placeholder="题名、编号、学生或学科代码" :time-scope="timeScope" refresh-label="刷新队列"
        :filter-summary="follow && followOptions[follow]" :busy="loading" @refresh="refreshWorkbench">
        <template #filters>
          <select v-if="dashboard.status.value !== 'SUBMITTED'" v-model="follow" aria-label="跟进情况">
            <option value="">全部情况</option>
            <option v-for="(label, key) in followOptions" :key="key" :value="key">{{ label }}</option>
          </select>
        </template>
        <button ref="rulesButton" type="button" data-dispatch-rules aria-haspopup="dialog"
          :disabled="actionPending" @click="showRules = true">匹配设置</button>
        <button type="button" data-extension-toggle :aria-expanded="showExtensions" :disabled="extensionPanel?.busy"
          title="全部时间的评阅延期待办"
          @click="extensionFocus = undefined; showExtensions = !showExtensions">
          延期审批<template v-if="pendingExtensions !== null"> · {{ pendingExtensions }}</template>
        </button>
      </QueueToolbar>
      <BlindRail v-if="demoEnabled"
        audience="平台运营可见学生、导师与专家身份及匹配依据"
        hidden-from="仅访问匿名论文，不提供原始版；身份不得外泄给学校或专家"
        stage="送审全程运营"
      />
      <p v-if="listError" role="alert" class="dispatch-page__error">
        {{ listError }} <button type="button" @click="loadWorkbench(false)">重试列表</button>
      </p>
      <p v-if="actionError && !liveSelected" role="alert" class="dispatch-page__error">{{ actionError }}</p>
      <p v-if="unconfirmed" role="alert" class="dispatch-page__error">
        未收到{{ unconfirmed.taskId ? '改派' : '派单' }}回执 · {{ unconfirmed.subject }} ·
        {{ loading ? '正在核对任务…' : '结果待核实，请核对任务后再操作' }}
      </p>
      <p v-if="refreshDue" role="status" class="dispatch-page__feedback">有论文已到等待截止时间，完成当前操作后刷新队列查看</p>
      <p v-if="feedback" role="status" class="dispatch-page__feedback">{{ feedback }}</p>

      <Transition name="timing-panel">
        <ExtensionPanel v-if="!demoEnabled && showExtensions" ref="extensionPanel" :focus-task-id="extensionFocus"
          @pending-count="pendingExtensions = $event" @clear-focus="extensionFocus = undefined" @changed="loadWorkbench()" />
      </Transition>
      <TaskProgressSummary v-if="!demoEnabled" live all-label="派单队列" :active="dashboard.status.value"
        :data="dashboard.data.value" :loading="dashboard.loading.value" :error="dashboard.error.value"
        :list-count="dashboard.listCount.value" :list-as-of="dashboard.listAsOf.value" :changed="dashboard.changed.value"
        :matches="filtering && dashboard.listCount.value != null ? filteredQueue.length : undefined"
        @filter="showStatus" @retry="dashboard.load" />
      <p v-if="!demoEnabled && loading" role="status">正在加载任务列表…</p>
      <p v-else-if="!demoEnabled && dashboard.status.value === 'SUBMITTED'" class="readonly-note">仅展示任务状态</p>
      <OperationsQueueTable v-if="demoEnabled" v-model:active="activeQueue" :queues="queues" />
      <div v-if="expertTarget !== null || (paperTarget !== null && !liveSelected)" class="expert-filter">
        <span v-if="paperTarget !== null && !loading && !liveSelected">原论文不在当前可派或可改派范围，请核对队列或时间范围</span>
        <span v-else-if="scopedCandidates.length">指定专家 · <strong>{{ scopedCandidates[0]?.name }}</strong> · {{ scopedCandidates[0]?.alias }}</span>
        <span v-else-if="liveSelected && candidateResultReady">本篇候选中未找到指定专家</span>
        <span v-else>仅看专家库所选专家<template v-if="!loading && !liveSelected"> · 请选择待派或可改派的论文</template></span>
        <button type="button" data-clear-expert :disabled="actionPending" @click="clearExpertTarget">查看全部候选</button>
      </div>

      <section v-if="demoEnabled || (!loading && !listError)" class="queue-panel" :data-queue-panel="activeQueue" aria-label="队列内容">
        <DispatchQueueTable v-if="!demoEnabled" :rows="returnedPaper ? [returnedPaper] : filteredQueue" :selected="selectedThesisId"
          :submitted="dashboard.status.value === 'SUBMITTED'" :searching="filtering"
          @select="choosePaper" @extension="reviewExtension" @clear="search = follow = ''" />
        <template v-if="demoEnabled ? activeQueue === 'PENDING_ASSIGNMENT' : liveSelected">
          <div v-if="demoEnabled" class="queue-panel__split">
            <div>
              <header class="queue-panel__header">
                <h2>待派列表</h2>
                <small>选择论文查看候选专家；单专家评审，一次只能指派 1 位。</small>
              </header>
              <ul class="dispatch-list">
                <li v-for="thesis in queueThesisRows()" :key="thesis.id" :data-thesis-row="thesis.id">
                  <button
                    type="button"
                    :data-thesis-id="thesis.id"
                    :class="{ active: thesis.id === selectedThesisId }"
                    @click="selectThesis(thesis.id)"
                  >
                    <strong>{{ thesis.anonymousId }}</strong>
                    <span>{{ thesis.title }}</span>
                    <small>{{ thesis.discipline.name }} · {{ thesis.tenantName }}</small>
                  </button>
                </li>
                <li v-if="queueThesisRows().length === 0" class="dispatch-list__empty">
                  待派列表为空：没有等待指派的论文。
                </li>
              </ul>
            </div>
            <DispatchDetailPanel :thesis="selectedThesis" />
          </div>

          <div class="dispatch-grid">
            <section class="candidate-section">
              <header>
                <div>
                  <span v-if="demoEnabled">MATCHED CANDIDATES</span>
                  <h2 ref="candidateHeading" tabindex="-1">候选专家<template v-if="liveSelected"> · {{ liveSelected.title }}</template></h2>
                </div>
                <small v-if="liveSelected">论文学科 · {{ disciplineLabel(liveSelected.discipline_code) }}<template v-if="liveSelected.matching?.require_match"> · 须命中研究方向或关键词</template></small>
                <small>{{ demoEnabled ? '回避命中项已自动禁选，无法强制跳过' : '身份信息仅平台可见' }}</small>
                <button v-if="!demoEnabled && isMobile" type="button" class="back-to-paper" @click="returnToPaper">{{ returnedPaper ? '展开派单队列' : '返回所选论文' }}</button>
              </header>
              <p v-if="liveSelected && actionError" role="alert" class="dispatch-page__error">
                {{ actionError }}
                <button v-if="staleQueue" type="button" data-refresh-paper @click="loadWorkbench(true, '', selectedThesisId)">刷新队列</button>
                <button v-else-if="!candidateResultReady" type="button" data-retry-candidates @click="retryCandidates">重试候选</button>
              </p>
              <p v-if="candidatesLoading" role="status" class="candidate-loading">正在匹配候选专家…</p>
              <p v-if="catalogError" role="alert" class="dispatch-page__error">
                学科名称加载失败，当前仅显示代码。<button type="button" @click="loadDisciplines">重试</button>
              </p>
              <p v-if="expertTarget !== null && candidateResultReady && !scopedCandidates.length" class="candidate-section__empty" role="status">
                未找到指定专家，请核对专家账号状态或改选其他论文。
              </p>
              <CandidateExpertTable v-else-if="selectedThesisId" :key="selectedThesisId" :preference-identity="demoEnabled ? null : authStore.user"
                v-model="selectedExpertIds"
                v-model:search="candidateSearch"
                :can-search="!demoEnabled && expertTarget === null && !!liveCandidates.length"
                :can-inspect="!demoEnabled && !!router && !actionPending && !unconfirmed"
                @inspect="router?.push({path:'/platform/experts', query:{expert:$event, thesis:selectedThesisId}})"
                :rows="scopedCandidates"
                :focused="expertTarget !== null"
                :mobile="isMobile"
                :show-demo-metrics="demoEnabled"
                :show-ranking="!demoEnabled"
                :result-ready="candidateResultReady"
              />
              <p v-else class="candidate-section__empty">请先选择一篇待派论文。</p>
            </section>
            <FeeRuleSnapshot v-if="demoEnabled" amount="300.00" currency="¥" version="FEE-2026-SPRING-v1" settlement="专家提交有效终审意见后进入学校人工结算清单" />
          </div>

          <footer v-if="targetUnavailable" class="dispatch-footer inactive">
            <p role="status">本篇无法指派给该专家，可改选论文或查看其他候选</p>
            <button type="button" @click="clearExpertTarget">查看全部候选</button>
          </footer>
          <footer v-else class="dispatch-footer" :class="{ inactive: !demoEnabled && !selectedExpert, picked: !demoEnabled && selectedExpert }">
            <p v-if="liveSelected" role="status">
              <span>{{ liveSelected.title }}</span><template v-if="availableCount"> · {{ selectedName || `${availableCount} 位可选，请选择一位专家` }}</template>
            </p>
            <p v-else-if="!selectedThesis" role="status">请先选择一篇待派论文。</p>
            <p v-else role="status">
              已选 {{ selectedExpertIds.length }} 位专家；{{ demoEnabled ? '演示批次' : '试点规则' }}固定为单专家，只能选择 1 位。
            </p>
            <button v-if="!demoEnabled && selectedExpert" type="button" data-action="clear-candidate"
              :disabled="actionPending" @click="clearCandidate">清除选择</button>
            <button v-if="!selectedReplacement"
              type="button"
              data-action="assign-experts"
              :disabled="!canAssign"
              @click="openConfirmation('ASSIGN', null)"
            >
              {{ actionPending ? '正在指派…' : assigned ? '已指派（只读）' : '指派选中专家' }}
            </button>
            <button v-if="selectedReplacement && !demoEnabled" type="button" data-action="reassign-selected" :disabled="!canReassign"
              @click="openConfirmation('REASSIGN', selectedReplacement.id)">改派给选中专家</button>
          </footer>
        </template>

        <template v-else-if="isBusyQueue">
          <header class="queue-panel__header">
            <h2>{{ queueLabels[activeQueue] }}</h2>
            <small>展示当前评阅中任务的进度；催审与延期会写入运营审计。</small>
          </header>
          <ul class="task-list">
            <li
              v-for="task in activeQueueTasks"
              :key="task.id"
              class="task-row"
              :data-task-id="task.id"
              :data-overdue="task.overdue ? 'true' : 'false'"
            >
              <div class="task-row__main">
                <strong>{{ task.anonymousId }}</strong>
                <span>{{ task.anonymousTitle }}</span>
                <small>评阅截止 {{ task.dueAt }}<template v-if="demoEnabled"> · 费用 ¥ {{ task.fee.toFixed(2) }}</template></small>
              </div>
              <div class="task-row__actions">
                <button
                  type="button"
                  data-action="remind-task"
                  @click="openConfirmation('REMIND', task.id)"
                >
                  催审
                </button>
                <button
                  type="button"
                  data-action="extend-task"
                  @click="openConfirmation('EXTEND', task.id)"
                >
                  延期
                </button>
              </div>
            </li>
            <li v-if="activeQueueTasks.length === 0" class="dispatch-list__empty">
              当前队列为空。
            </li>
          </ul>
        </template>

        <template v-else-if="activeQueue === 'PENDING_REASSIGNMENT'">
          <header class="queue-panel__header">
            <h2>已拒绝待改派</h2>
            <small>专家已拒绝接单；选择替代专家并填写原因后重新指派（原任务关闭，保留历史）。</small>
          </header>
          <ul class="task-list">
            <li
              v-for="task in rejectedTasks"
              :key="task.id"
              class="task-row"
              :data-task-id="task.id"
            >
              <div class="task-row__main">
                <strong>{{ task.anonymousId }}</strong>
                <span>{{ task.anonymousTitle }}</span>
                <small>原任务已拒绝<template v-if="demoEnabled"> · 费用 ¥ {{ task.fee.toFixed(2) }}</template></small>
              </div>
              <button
                type="button"
                data-action="reassign-task"
                @click="openConfirmation('REASSIGN', task.id)"
              >
                改派
              </button>
            </li>
            <li v-if="rejectedTasks.length === 0" class="dispatch-list__empty">
              当前队列为空。
            </li>
          </ul>
        </template>

        <template v-else-if="demoEnabled">
          <header class="queue-panel__header">
            <h2>{{ queueLabels[activeQueue] }}</h2>
            <small>该队列由论文与任务状态投影生成；演示数据为本地快照。</small>
          </header>
          <ul class="dispatch-list">
            <li v-for="thesis in queueThesisRows()" :key="thesis.id" :data-thesis-id="thesis.id">
              <div class="dispatch-list__plain">
                <strong>{{ thesis.anonymousId }}</strong>
                <span>{{ thesis.title }}</span>
                <small>{{ thesis.discipline.name }} · {{ thesis.tenantName }} · 第 {{ thesis.round }} 轮</small>
              </div>
            </li>
            <li v-if="queueThesisRows().length === 0" class="dispatch-list__empty">
              当前队列为空。
            </li>
          </ul>
        </template>
      </section>
    </div>

    <template #modal>
      <DispatchRulesDialog v-if="showRules" @close="closeRules" />
      <div v-if="confirmation" class="dialog-backdrop">
          <section
            ref="confirmDialog"
            class="action-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="action-dialog-title"
            @keydown="handleConfirmationKeydown"
          >
            <h2 id="action-dialog-title">
              {{
                confirmation.kind === 'ASSIGN'
                  ? '确认指派选中专家？'
                  : confirmation.kind === 'REASSIGN'
                    ? '确认改派？'
                    : confirmation.kind === 'REMIND'
                      ? '确认催审？'
                      : '确认延期？'
              }}
            </h2>
            <template v-if="confirmation.kind === 'ASSIGN'">
              <p>
                指派后将邀请该专家接单。同一论文只保留一个当前有效任务。
              </p>
              <dl class="action-dialog__facts">
                <div>
                  <dt>论文</dt>
                  <dd v-if="liveSelected">{{ liveSelected.title }} · {{ liveSelected.thesis_id.slice(0, 8) }}</dd>
                  <dd v-else>{{ selectedThesis?.anonymousId }} · {{ selectedThesis?.title }}</dd>
                </div>
                <div>
                  <dt>专家</dt>
                  <dd>{{ selectedDetails }}</dd>
                </div>
                <div v-if="demoEnabled">
                  <dt>费用</dt>
                  <dd>¥ 300.00（固化于本批次规则）</dd>
                </div>
              </dl>
            </template>
            <template v-else-if="confirmation.kind === 'REASSIGN'">
              <p>改派将关闭原任务，在同一轮次新建任务，历史记录保留。</p>
              <p v-if="liveSelected?.pending_extension" class="dispatch-page__error">原任务的待审延期申请将失效</p>
              <p v-if="liveSelected">{{ liveSelected.title }} · {{ liveSelected.thesis_id.slice(0, 8) }} · 替代专家 {{ selectedDetails }}</p>
              <label v-if="demoEnabled">
                <span>替代专家（必选）</span>
                <select v-model="reassignExpertId" name="reassignExpertId">
                  <option value="" disabled>请选择替代专家</option>
                  <option v-for="candidate in matches" :key="candidate.id" :value="candidate.id" :disabled="!candidate.selectable">
                    {{ candidate.name }}（{{ candidate.unit }} · {{ candidate.title }}）{{ candidate.selectable ? '' : ' · 不可指派' }}
                  </option>
                </select>
              </label>
              <label v-if="demoEnabled">
                <span>改派原因（必填）</span>
                <textarea
                  v-model="reason"
                  name="reassignReason"
                  rows="3"
                  placeholder="如：原专家出差无法接单"
                />
              </label>
            </template>
            <template v-else-if="confirmation.kind === 'REMIND'">
              <p>将向专家发送催审提醒（演示投影，不模拟真实通知发送）。</p>
            </template>
            <template v-else>
              <label>
                <span>延期天数（1–30）</span>
                <input v-model.number="extendDays" type="number" min="1" max="30" name="extendDays" />
              </label>
              <p>延期后评阅截止时间顺延，并写入运营审计。</p>
            </template>
            <footer>
              <button
                type="button"
                data-action="cancel-confirmation"
                @click="() => closeConfirmation()"
              >
                取消
              </button>
              <button
                type="button"
                :data-action="
                  confirmation.kind === 'ASSIGN'
                    ? 'confirm-assign'
                    : confirmation.kind === 'REASSIGN'
                      ? 'confirm-reassign'
                      : confirmation.kind === 'REMIND'
                        ? 'confirm-remind'
                        : 'confirm-extend'
                "
                :disabled="
                  actionPending ||
                  (confirmation.kind === 'REASSIGN' && (!reassignExpertId || (demoEnabled && !reason.trim())))
                "
                @click="confirmAction"
              >
                {{ actionPending ? '正在提交…' : confirmation.kind === 'ASSIGN' ? '确认指派' : confirmation.kind === 'REASSIGN' ? '确认改派' : '确认' }}
              </button>
            </footer>
          </section>
        </div>
    </template>
  </PortalLayout>
</template>

<style scoped>
.timing-panel-enter-active,.timing-panel-leave-active{transition:opacity .18s,transform .18s}.timing-panel-enter-from,.timing-panel-leave-to{opacity:0;transform:translateY(3px)}

.dispatch-page.live { gap:clamp(.5rem,1vw,.85rem); grid-template-columns:minmax(0,1fr) }
[data-extension-toggle][aria-expanded=true] { background:var(--color-primary-50); color:var(--color-primary) }
.readonly-note { color:#54677f; font-size:.85rem }
.expert-filter { display:flex; flex-wrap:wrap; align-items:center; gap:.25rem 1rem; padding:.25rem .75rem; background:#eaf2fc; font-size:.88rem; overflow-wrap:anywhere }
.expert-filter button { margin-left:auto; padding:.45rem 0; color:var(--color-primary); font-weight:600; cursor:pointer }
.dispatch-page__error button { text-decoration:underline; cursor:pointer }
.live .dispatch-grid, .live .queue-panel { grid-template-columns:minmax(0,1fr) }
.live .candidate-section > header { gap:.5rem; flex-wrap:wrap }
.live .candidate-section h2 { scroll-margin-top:1rem; font-family:var(--font-body); font-weight:600; }
.back-to-paper { color:var(--color-primary); font-size:.85rem; padding:.4rem 0; cursor:pointer; }
.live .queue-panel {gap:.75rem}
.live .dispatch-footer {background:white}
.live .candidate-section h2, .live .dispatch-footer p, .dispatch-page__feedback, .action-dialog__facts dd { overflow-wrap:anywhere }
.live .dispatch-footer p {font-size:.86rem}
.live .dispatch-footer button { flex-shrink:0 }
.live .dispatch-footer.picked p {margin-right:auto;min-width:0}
.live .dispatch-footer [data-action=clear-candidate] {
  background:transparent; border:0; color:var(--color-primary); font-weight:500; padding-inline:.25rem;
}
.live .dispatch-footer {z-index:3}
@media(max-width:900px) {
  .live .dispatch-footer.inactive { position:static; box-shadow:none; }
  .live .dispatch-footer.picked {display:grid;grid-template-columns:1fr auto;gap:.25rem .5rem}
  .live .dispatch-footer.picked p {grid-column:1/-1;margin-right:0}
  .live .dispatch-footer.picked p span {display:inline-block;max-width:48%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:bottom}
  .live .dispatch-footer.picked button {min-height:2.75rem}
  .live .dispatch-footer [data-action=clear-candidate] {justify-self:start}
}
.live .candidate-section small { font-size:.8rem; color:#536579 }
.candidate-loading { padding:.65rem .85rem; color:var(--color-primary); background:var(--color-bg); font-size:.875rem }

.dispatch-page {
  display: grid;
  min-width: 0;
  gap: 1rem;
}
.dispatch-page__error,
.dispatch-page__feedback {
  margin: 0;
  padding: 0.6rem 0.8rem;
  border-radius: var(--radius-sm);
  font-size: 0.72rem;
}
.dispatch-page__error {
  border: 1px solid #e5b6b6;
  background: #fceded;
  color: #9c2929;
}
.dispatch-page__feedback {
  border: 1px solid #bcd9bf;
  background: #edf7ee;
  color: #27672d;
}
.queue-panel {
  display: grid;
  min-width: 0;
  gap: 1rem;
}
.queue-panel__split {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  gap: 1rem;
  align-items: start;
}
.queue-panel__header {
  display: flex;
  align-items: baseline;
  gap: 0.75rem;
  margin-bottom: 0.55rem;
}
.queue-panel__header h2 {
  margin: 0;
  color: #263744;
  font-family: var(--font-display);
  font-size: 1rem;
}
.queue-panel__header small {
  color: #78848e;
  font-size: 0.68rem;
}
.dispatch-list {
  display: grid;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.dispatch-list li > button {
  display: grid;
  width: 100%;
  gap: 0.2rem;
  padding: 0.7rem 0.85rem;
  border: 1px solid #d8e0e6;
  border-radius: var(--radius-sm);
  background: #fff;
  text-align: left;
  cursor: pointer;
}
.dispatch-list li > button:hover {
  border-color: var(--color-primary);
}
.dispatch-list li > button.active {
  border-color: var(--color-primary);
  background: var(--color-primary-50);
}
.dispatch-list strong {
  color: #1b4f8a;
  font-family: var(--font-data);
  font-size: 0.72rem;
}
.dispatch-list span {
  color: #32434f;
  font-size: 0.76rem;
}
.dispatch-list small {
  color: #89939b;
  font-size: 0.65rem;
}
.dispatch-list__plain {
  display: grid;
  gap: 0.2rem;
  padding: 0.7rem 0.85rem;
  border: 1px solid #d8e0e6;
  border-radius: var(--radius-sm);
  background: #fff;
}
.dispatch-list__empty {
  padding: 1.25rem 0.85rem;
  border: 1px dashed #d3dbe2;
  border-radius: var(--radius-sm);
  background: #fbfcfd;
  color: #89939b;
  font-size: 0.72rem;
  text-align: center;
}
.task-list {
  display: grid;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.task-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.75rem 0.9rem;
  border: 1px solid #d8e0e6;
  border-radius: var(--radius-sm);
  background: #fff;
}
.task-row[data-overdue='true'] {
  border-color: #e5b6b6;
  background: #fdf5f5;
}
.task-row__main {
  display: grid;
  gap: 0.2rem;
}
.task-row__main strong {
  color: #1b4f8a;
  font-family: var(--font-data);
  font-size: 0.72rem;
}
.task-row__main span {
  color: #32434f;
  font-size: 0.76rem;
}
.task-row__main small {
  color: #89939b;
  font-size: 0.65rem;
}
.task-row__actions {
  display: flex;
  flex: none;
  gap: 0.5rem;
}
.task-row button,
.task-row__actions button {
  min-height: 2.1rem;
  padding: 0.35rem 0.7rem;
  border: 1px solid #1b4f8a;
  border-radius: 0.3rem;
  background: #fff;
  color: #1b4f8a;
  font-weight: 650;
  cursor: pointer;
}
.dispatch-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 19rem;
  gap: 1rem;
  align-items: start;
}
.candidate-section {
  min-width: 0;
}
.candidate-section > header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  margin-bottom: 0.55rem;
}
.candidate-section header span {
  color: #687682;
  font-family: var(--font-data);
  font-size: 0.65rem;
  letter-spacing: 0.12em;
}
.candidate-section h2 {
  margin: 0.15rem 0 0;
  color: #263744;
  font-family: var(--font-display);
  font-size: 1rem;
}
.candidate-section small {
  color: #78848e;
  font-size: 0.68rem;
}
.candidate-section__empty {
  margin: 0;
  padding: 1.5rem 0;
  border: 1px dashed #d3dbe2;
  border-radius: var(--radius-sm);
  background: #fbfcfd;
  color: #89939b;
  font-size: 0.72rem;
  text-align: center;
}
.dispatch-footer {
  position: sticky;
  bottom: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.75rem 0.9rem;
  border: 1px solid #cfd9e1;
  background: rgb(255 255 255 / 0.96);
  box-shadow: 0 -0.5rem 1.5rem rgb(31 55 76 / 0.06);
}
.dispatch-footer p {
  margin: 0;
  color: #586874;
  font-size: 0.72rem;
}
.dispatch-footer button {
  min-height: 2.5rem;
  padding: 0.45rem 0.8rem;
  border: 1px solid #1b4f8a;
  border-radius: 0.35rem;
  background: #1b4f8a;
  color: white;
  font-weight: 650;
  cursor: pointer;
}
.dispatch-footer button:disabled {
  border-color: #c5ced6;
  background: #dde3e8;
  color: #7e8992;
  cursor: not-allowed;
}
.dialog-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  padding: 1rem;
  background: rgb(15 30 45 / 0.45);
}
.action-dialog {
  width: min(30rem, 100%);
  max-height: min(38rem, calc(100vh - 2rem));
  overflow-y: auto;
  padding: 1.15rem 1.25rem;
  border-radius: var(--radius-lg);
  background: #fff;
  box-shadow: var(--shadow-md);
}
.action-dialog h2 {
  margin: 0 0 0.6rem;
  color: #263744;
  font-family: var(--font-display);
  font-size: 1rem;
}
.action-dialog p {
  margin: 0 0 0.8rem;
  color: #586874;
  font-size: 0.72rem;
  line-height: 1.6;
}
.action-dialog__facts {
  display: grid;
  gap: 0.45rem;
  margin: 0 0 0.9rem;
  padding: 0.75rem;
  border: 1px solid #e2e7eb;
  border-radius: var(--radius-sm);
  background: #f8fafb;
}
.action-dialog__facts div {
  display: grid;
  grid-template-columns: 4rem 1fr;
  gap: 0.5rem;
}
.action-dialog__facts dt {
  color: #78848e;
  font-size: 0.7rem;
}
.action-dialog__facts dd {
  margin: 0;
  color: #3e4e5a;
  font-size: 0.72rem;
}
.action-dialog label {
  display: grid;
  gap: 0.3rem;
  margin-bottom: 0.7rem;
  color: #5b6a76;
  font-size: 0.72rem;
}
.action-dialog select,
.action-dialog textarea,
.action-dialog input[type='number'] {
  min-height: 2.3rem;
  padding: 0.4rem 0.6rem;
  border: 1px solid #cbd8e3;
  border-radius: var(--radius-sm);
  font-size: 0.75rem;
}
.action-dialog textarea {
  resize: vertical;
}
.action-dialog footer {
  display: flex;
  justify-content: flex-end;
  gap: 0.6rem;
  margin-top: 0.8rem;
}
.action-dialog footer button {
  min-height: 2.4rem;
  padding: 0.4rem 0.85rem;
  border: 1px solid #c5ced6;
  border-radius: var(--radius-sm);
  background: #fff;
  color: #4b5966;
  font-weight: 650;
  cursor: pointer;
}
.action-dialog footer button:last-child {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: #fff;
}
.action-dialog footer button:disabled {
  border-color: #c5ced6;
  background: #dde3e8;
  color: #7e8992;
  cursor: not-allowed;
}
@media (max-width: 1000px) {
  .queue-panel__split,
  .dispatch-grid {
    grid-template-columns: 1fr;
  }
}
</style>
