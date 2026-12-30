<script setup lang="ts">
import TimeScopeSelect from '@/components/app/TimeScopeSelect.vue'
import { useTimeScope } from '@/composables/useTimeScope'
import { computed, defineAsyncComponent, nextTick, onMounted, ref, watch, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'

import BlindRail from '@/components/app/BlindRail.vue'
import { useStudentPortalService } from '@/demo/serviceProvider'
import { deleteThesis, getThesis, listTheses, withdrawThesis } from '@/api/theses'
import { eligibilitySummary, toStudentThesisDetail, type WorkspaceEligibility } from '@/api/adapters'
import { fetchEligibility } from '@/api/auth'
import { apiStatus, isConflict } from '@/api/errors'
import type {
  DemoAction,
  StudentAction,
  StudentThesisDetail,
} from '@/demo/types'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'

import EligibilityCard from '../components/EligibilityCard.vue'
import StudentProgressTimeline from '../components/StudentProgressTimeline.vue'
import StudentThesisDetailDrawer from '../components/StudentThesisDetailDrawer.vue'
import StudentThesisFilters, {
  type StudentThesisFilter,
} from '../components/StudentThesisFilters.vue'
import StudentThesisTable from '../components/StudentThesisTable.vue'

type ConfirmationAction = 'DELETE_DRAFT' | 'WITHDRAW_BEFORE_DISPATCH' | 'REQUEST_WITHDRAWAL'

const authStore = useAuthStore()
const timeScope = useTimeScope()
const demoEnabled = import.meta.env.VITE_DEMO_MODE === 'true'
const StudentDemoScenarioController = demoEnabled
  ? defineAsyncComponent(() => import('../components/StudentDemoScenarioController.vue'))
  : null
const router = useRouter()
const service = demoEnabled ? useStudentPortalService() : null
const theses = ref<StudentThesisDetail[]>([])
const eligibility = ref<WorkspaceEligibility | null>(null)
const selectedThesisId = ref<string | null>(null)
const filter = ref<StudentThesisFilter>('ALL')
const search = ref('')
const loading = ref(true)
const listError = ref('')
const feedback = ref('')
const eligibilityReason = ref('')
const creating = ref(false)
const drawerOpen = ref(false)
const confirmation = ref<{ action: ConfirmationAction; thesis: StudentThesisDetail } | null>(null)
const confirmationAction = computed(() => confirmation.value?.action)
const withdrawalReason = ref('')
const actionPending = ref(false)
const demoDialogOpen = ref(false)
const overlayOpener = ref<HTMLElement | null>(null)
const dashboardRoot = ref<HTMLElement>()
const confirmationDialog = ref<HTMLElement>()
const cancelConfirmation = ref<HTMLButtonElement>()

const selectedThesis = computed(
  () => theses.value.find((thesis) => thesis.id === selectedThesisId.value) ?? null,
)
const currentPaper = computed(() => {
  const batch = eligibility.value
  if (demoEnabled || !batch?.batchId) return
  return theses.value.find(t => t.batchId === batch.batchId && t.stage !== 'TERMINATED' &&
    (!batch.activeThesisId || batch.activeThesisId === t.id))
})
const canOpenEditor = computed(() => currentPaper.value
  ? currentPaper.value.allowedActions.includes('EDIT_THESIS')
  : eligibility.value?.eligible && !eligibility.value.activeThesisId)
const hiddenPaperId = computed(() => {
  const id = eligibility.value?.activeThesisId
  return id && !theses.value.some(t => t.id === id) ? id : null
})

function needsStudentAction(thesis: StudentThesisDetail) {
  return (
    thesis.allowedActions.includes('EDIT_THESIS') || thesis.allowedActions.includes('DELETE_DRAFT')
  )
}

function isInReview(thesis: StudentThesisDetail) {
  return ['SCHOOL_REVIEW', 'EXPERT_REVIEW', 'RESULT_PROCESSING'].includes(
    thesis.studentVisibleStage,
  )
}

const stats = computed(() => ({
  needsAction: theses.value.filter(needsStudentAction).length,
  inReview: theses.value.filter(isInReview).length,
  completed: theses.value.filter((thesis) => thesis.studentVisibleStage === 'COMPLETED').length,
}))

function matchesFilter(thesis: StudentThesisDetail, value: StudentThesisFilter) {
  if (value === 'NEEDS_ACTION') return needsStudentAction(thesis)
  if (value === 'IN_REVIEW') return isInReview(thesis)
  if (value === 'COMPLETED') return thesis.studentVisibleStage === 'COMPLETED'
  return true
}

function matchingTheses(value = filter.value, query = search.value) {
  const normalized = query.trim().toLocaleLowerCase()
  return theses.value.filter((thesis) => {
    if (!matchesFilter(thesis, value)) return false
    if (!normalized) return true
    return [thesis.title, thesis.anonymousId, thesis.id, thesis.batchName, thesis.discipline.code, thesis.discipline.name].some(
      (candidate) => candidate.toLocaleLowerCase().includes(normalized),
    )
  })
}

const filteredTheses = computed(() => matchingTheses())

function chooseInitialThesis() {
  const visible = filteredTheses.value
  const next = visible.find(needsStudentAction) ?? visible[0] ?? null
  selectedThesisId.value = next?.id ?? null
}

function keepSelectionVisible(candidates: StudentThesisDetail[]) {
  if (candidates.some((thesis) => thesis.id === selectedThesisId.value)) return
  selectedThesisId.value = candidates[0]?.id ?? null
  drawerOpen.value = false
}

function updateFilter(value: StudentThesisFilter) {
  filter.value = value
  keepSelectionVisible(matchingTheses(value, search.value))
}

function updateSearch(value: string) {
  search.value = value
  keepSelectionVisible(matchingTheses(filter.value, value))
}

function clearFilters() {
  search.value = ''
  filter.value = 'ALL'
  chooseInitialThesis()
}

function selectThesis(id: string) {
  selectedThesisId.value = id
  feedback.value = ''
}

let listGeneration = 0
let revealOnReload: string | null = null
function revealCurrentPaper() {
  clearFilters()
  revealOnReload = hiddenPaperId.value
  if (timeScope.scope.value === 'all') void loadWorkspaceData(false)
  else timeScope.setScope('all')
}

async function loadWorkspaceData(preserveSelection = true) {
  const request = ++listGeneration
  const target = revealOnReload
  revealOnReload = null
  loading.value = true
  listError.value = ''
  try {
    const [loadedEligibility, loaded] = await Promise.all([
      demoEnabled && service
        ? service.getStudentEligibility()
        : fetchEligibility().then(eligibilitySummary, () => null),
      demoEnabled && service
        ? service.listStudentTheses()
        : listTheses(...timeScope.request()).then((items) => items.map(toStudentThesisDetail)),
    ])
    if (request !== listGeneration) return
    eligibility.value = loadedEligibility
    eligibilityReason.value = ''
    theses.value = loaded
    if (target && loaded.some((thesis) => thesis.id === target)) {
      selectedThesisId.value = target
      drawerOpen.value = true
    } else if (!preserveSelection || !filteredTheses.value.some((thesis) => thesis.id === selectedThesisId.value)) {
      chooseInitialThesis()
      if (target) feedback.value = '未找到原论文，请核对最新的批次和论文状态。'
    }
  } catch {
    if (request !== listGeneration) return
    listError.value = '论文列表加载失败，请重新加载。'
  } finally {
    if (request === listGeneration) loading.value = false
  }
}

async function refreshEligibility() {
  feedback.value = ''
  await loadWorkspaceData()
  await nextTick()
  if (document.activeElement !== document.body) return
  dashboardRoot.value?.querySelector<HTMLElement>('button[data-action]:enabled')?.focus()
}

function replaceThesis(detail: StudentThesisDetail) {
  theses.value = theses.value.map((thesis) => (thesis.id === detail.id ? detail : thesis))
  selectedThesisId.value = detail.id
  keepSelectionVisible(matchingTheses())
}

async function refreshSelectedThesis() {
  if (!selectedThesisId.value) return
  if (demoEnabled && service) {
    replaceThesis(await service.getStudentThesis(selectedThesisId.value))
    return
  }
  replaceThesis(toStudentThesisDetail(await getThesis(selectedThesisId.value)))
}

async function refreshDemoProjection() {
  await loadWorkspaceData(true)
}

function errorCode(error: unknown) {
  if (!error || typeof error !== 'object' || !('code' in error)) return undefined
  return String(error.code)
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '操作未完成，请重试。'
}

async function createThesis() {
  if (creating.value || loading.value || listError.value || !canOpenEditor.value) return
  creating.value = true
  feedback.value = ''
  try {
    if (demoEnabled && service) {
      const created = await service.createStudentDraft()
      await router.push({path:'/student/thesis/edit',query:{thesisId:created.id}})
    } else {
      const existing = currentPaper.value
      await router.push({path:'/student/thesis/edit',query:existing ? {thesisId:existing.id} : {}})
    }
  } catch (error) {
    if (errorCode(error) === 'NOT_ELIGIBLE') eligibilityReason.value = errorMessage(error)
    else feedback.value = errorMessage(error)
  } finally {
    creating.value = false
  }
}

function rememberOverlayOpener() {
  if (document.activeElement instanceof HTMLElement) {
    overlayOpener.value = document.activeElement
  }
}

async function restoreOverlayOpener() {
  await nextTick()
  await nextTick()
  const selectedRow = selectedThesisId.value
    ? dashboardRoot.value?.querySelector<HTMLElement>(
        `[data-thesis-id="${selectedThesisId.value}"]`,
      )
    : undefined
  const target = overlayOpener.value?.isConnected
    ? overlayOpener.value
    : (selectedRow ??
      dashboardRoot.value?.querySelector<HTMLElement>('[data-action="create-thesis"]'))
  target?.focus()
  overlayOpener.value = null
}

function openDetail(row: { id: string }) {
  rememberOverlayOpener()
  selectThesis(row.id)
  drawerOpen.value = true
}

async function closeDrawer() {
  drawerOpen.value = false
  await restoreOverlayOpener()
}

async function openConfirmation(action: ConfirmationAction) {
  if (!selectedThesis.value) return
  confirmation.value = { action, thesis: selectedThesis.value }
  withdrawalReason.value = ''
  drawerOpen.value = false
  await nextTick()
  cancelConfirmation.value?.focus()
}

async function closeConfirmation() {
  if (actionPending.value) return
  confirmation.value = null
  withdrawalReason.value = ''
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
    confirmationDialog.value?.querySelectorAll<HTMLElement>('textarea, button:not(:disabled)') ??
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
  if (!confirmation.value || actionPending.value) return
  const { action, thesis } = confirmation.value
  const thesisId = thesis.id
  if (action !== 'DELETE_DRAFT' && !withdrawalReason.value.trim()) return
  actionPending.value = true
  feedback.value = ''
  try {
    if (action === 'DELETE_DRAFT') {
      if (demoEnabled && service) await service.deleteStudentDraft(thesisId)
      else if (thesis.contentRevision) await deleteThesis(thesisId, thesis.contentRevision)
      else throw new Error('缺少草稿版本，未删除。请刷新列表。')
      confirmation.value = null
      await loadWorkspaceData(false)
      keepSelectionVisible(matchingTheses())
      feedback.value = '草稿已删除。'
      return
    }

    const reason = withdrawalReason.value.trim()
    if (action === 'WITHDRAW_BEFORE_DISPATCH') {
      if (demoEnabled && service) {
        replaceThesis(await service.withdrawStudentThesis(thesisId, reason))
      } else {
        if (thesis.version == null) throw new Error('缺少论文版本，请刷新列表。')
        replaceThesis(toStudentThesisDetail(await withdrawThesis(thesisId, thesis.version, reason, { handlesConflict: true })))
      }
      feedback.value = '论文已撤回，可继续修改材料。'
    } else if (demoEnabled && service) {
      await service.requestStudentWithdrawal(thesisId, reason)
      await refreshSelectedThesis()
      feedback.value = '撤回申请已提交学校处理。'
    } else {
      feedback.value = '派单后撤回申请尚未接入真实接口。'
    }
    confirmation.value = null
    withdrawalReason.value = ''
  } catch (error) {
    confirmation.value = null
    const missing = apiStatus(error) === 404
    if (isConflict(error) || missing) {
      await loadWorkspaceData()
      feedback.value = missing ? '论文已移除或不可见。'
        : action === 'DELETE_DRAFT' ? '草稿已变更，本次未删除。请核对最新内容。'
        : '论文状态已变更，本次未撤回。请核对最新状态。'
    } else if (errorCode(error) === 'STATE_CONFLICT') {
      await refreshSelectedThesis()
      feedback.value = '论文状态已更新，本次操作未执行。'
    } else {
      feedback.value = `${errorMessage(error)} 请重试。`
    }
  } finally {
    actionPending.value = false
    if (!confirmationAction.value) await restoreOverlayOpener()
  }
}

async function handleAction(action: DemoAction, row?: { id: string }) {
  if (row) {
    rememberOverlayOpener()
    selectThesis(row.id)
  }
  if (action === 'EDIT_THESIS' && selectedThesisId.value) {
    await router.push({ path: '/student/thesis/edit', query: { thesisId: selectedThesisId.value } })
  } else if (action === 'VIEW_RESULT' && selectedThesisId.value) {
    await router.push({ path: '/student/results', query: { thesisId: selectedThesisId.value } })
  } else if (action === 'VIEW_THESIS') {
    drawerOpen.value = true
  } else if (['DELETE_DRAFT', 'WITHDRAW_BEFORE_DISPATCH', 'REQUEST_WITHDRAWAL'].includes(action)) {
    await openConfirmation(action as ConfirmationAction)
  }
}

function handleDrawerAction(action: StudentAction) {
  void handleAction(action)
}

onMounted(() => void loadWorkspaceData(false))
watch([timeScope.scope, timeScope.identity], ([, identity], [, previous]) => {
  if (demoEnabled) return
  if (identity !== previous) revealOnReload = null
  listGeneration++
  confirmation.value = null
  drawerOpen.value = false
  withdrawalReason.value = ''
  overlayOpener.value = null
  feedback.value = ''
  eligibility.value = null
  theses.value = []
  selectedThesisId.value = null
  if (authStore.user) void loadWorkspaceData(false)
})
onBeforeUnmount(() => { listGeneration++ })
</script>

<template>
  <PortalLayout
    :menu-items="portalMenus('student', demoEnabled)"
    active-path="/student/dashboard"
    :context-label="demoEnabled ? '学生端 · 海岳大学' : '学生端 · ' + (authStore.user?.tenantCode ?? '本校')"
    :user-name="authStore.user?.displayName ?? '林知远'"
    :background-locked="drawerOpen || Boolean(confirmationAction) || demoDialogOpen"
  >
    <div ref="dashboardRoot" class="student-dashboard">
      <header class="work-tools">
        <h1>我的论文</h1>
        <TimeScopeSelect v-if="!demoEnabled && (theses.length > 1 || timeScope.scope.value !== 'all')"
          compact :model-value="timeScope.scope.value" :meta="timeScope.meta.value" @update:model-value="timeScope.setScope" />
        <button v-if="demoEnabled || canOpenEditor"
          class="primary" type="button" data-action="create-thesis"
          :title="currentPaper?.title" :disabled="creating || loading || !!listError || !canOpenEditor" @click="createThesis">
          {{ creating ? '正在打开…' : currentPaper ? '继续编辑' : '新建论文' }}
        </button>
      </header>
      <BlindRail v-if="demoEnabled"
        audience="本人论文、公开流程和学校处理说明"
        hidden-from="评审专家身份、内部派单队列和账务信息"
        stage="学生五阶段"
      />

      <template v-if="!loading && !listError">
        <EligibilityCard v-if="eligibility && ((!currentPaper && !hiddenPaperId) || !eligibility.eligible || eligibility.deadline)"
          :eligible="eligibility.eligible"
          :reason="eligibility.reason"
          :batch-name="eligibility.batchName"
          :deadline="eligibility.deadline"
          :hint="currentPaper && canOpenEditor && !eligibility.eligible ? '本批已有草稿，仍可继续编辑。' : eligibility.hint"
        >
          <button v-if="!demoEnabled && !eligibility.eligible" type="button" data-action="refresh-eligibility"
            :disabled="creating" @click="refreshEligibility">刷新资格</button>
        </EligibilityCard>
        <div v-else-if="!eligibility" class="workspace-error" role="alert">
          <p>送审资格加载失败，暂时不能新建论文。已保存的论文仍可查看。</p>
          <button type="button" data-action="retry-eligibility" @click="refreshEligibility">重新查询资格</button>
        </div>
        <div v-if="hiddenPaperId" class="existing-paper">
          <div>
            <strong v-if="eligibility?.eligible && !eligibility.deadline">{{ eligibility.batchName }}</strong>
            <p>{{ timeScope.scope.value === 'past_year' ? '本批已有论文，创建时间早于当前范围。' : '本批已有论文，请重新读取。' }}</p>
          </div>
          <button type="button" data-action="reveal-current" title="切换到全部时间并打开本批次已有论文" @click="revealCurrentPaper">
            查看本批论文
          </button>
        </div>
      </template>
      <p v-if="eligibilityReason" class="eligibility-note" role="alert">
        {{ eligibilityReason }}
      </p>

      <p v-if="feedback" class="workspace-feedback" role="status">{{ feedback }}</p>

      <section v-if="listError" class="workspace-error" role="alert">
        <p>{{ listError }}</p>
        <button type="button" data-action="reload-theses" @click="loadWorkspaceData(false)">
          重新加载
        </button>
      </section>
      <p v-else-if="loading" class="workspace-loading" role="status">正在加载论文记录…</p>

      <template v-else>
        <StudentThesisFilters v-if="demoEnabled || theses.length > 1 || (theses.length && (search || filter !== 'ALL'))"
          :model-value="filter"
          :search="search"
          :stats="stats"
          @update:model-value="updateFilter"
          @update:search="updateSearch"
        />

        <p v-if="!demoEnabled && !theses.length && !hiddenPaperId && timeScope.scope.value === 'past_year'" class="earlier-papers">
          近一年没有新建论文
          <button type="button" @click="timeScope.setScope('all')">查看全部时间</button>
        </p>
        <section v-else-if="demoEnabled && !theses.length" class="workspace-empty">
          <span aria-hidden="true">稿</span>
          <h2>还没有论文记录</h2>
          <p v-if="eligibility?.eligible">新建论文后可保存材料草稿，并在提交后查看学校审核与送审进度。</p>
        </section>

        <template v-else-if="theses.length">
          <StudentProgressTimeline v-if="demoEnabled && selectedThesis" :thesis="selectedThesis" />

          <section class="thesis-list" aria-labelledby="thesis-list-title">
            <header :class="{ 'sr-only': !demoEnabled && theses.length === 1 }">
              <div>
                <h2 id="thesis-list-title">论文记录</h2>
              </div>
              <small>显示 {{ filteredTheses.length }} / {{ theses.length }} 篇</small>
            </header>
            <p v-if="!filteredTheses.length" class="no-matches" role="status">
              没有符合条件的论文
              <button type="button" data-action="clear-filters" @click="clearFilters">清除筛选</button>
            </p>
            <StudentThesisTable v-else
              :rows="filteredTheses"
              :live="!demoEnabled"
              :selected-thesis-id="selectedThesisId"
              @select="selectThesis"
              @detail="openDetail"
              @action="handleAction"
            />
          </section>
          <StudentProgressTimeline v-if="!demoEnabled && selectedThesis" :thesis="selectedThesis" :compact="filteredTheses.length === 1" />
        </template>
      </template>
    </div>

    <StudentDemoScenarioController
      v-if="StudentDemoScenarioController"
      :enabled="demoEnabled"
      @changed="refreshDemoProjection"
      @reset-dialog-change="demoDialogOpen = $event"
    />

    <template #modal>
      <StudentThesisDetailDrawer
        v-if="drawerOpen && selectedThesis"
        :live="!demoEnabled"
        :thesis="selectedThesis"
        @close="closeDrawer"
        @action="handleDrawerAction"
      />

      <div v-if="confirmation" class="dialog-backdrop">
        <section
          ref="confirmationDialog"
          class="action-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="action-dialog-title"
          @keydown="handleConfirmationKeydown"
        >
          <h2 id="action-dialog-title">
            {{
              confirmationAction === 'DELETE_DRAFT'
                ? '确认删除草稿？'
                : confirmationAction === 'REQUEST_WITHDRAWAL'
                  ? '确认提交撤回申请？'
                  : '确认撤回至草稿？'
            }}
          </h2>
          <strong>{{ confirmation.thesis.title || '未命名论文' }}</strong>
          <p v-if="confirmationAction === 'DELETE_DRAFT'">
            删除后该草稿将从我的论文中移除，原材料不能再访问。
          </p>
          <template v-else>
            <p v-if="confirmationAction === 'REQUEST_WITHDRAWAL'">
              申请将提交学校处理，当前送审评阅阶段不会改变。
            </p>
            <p v-else>撤回后论文返回材料准备阶段，已提交记录仍保留在公开时间线中。</p>
            <label>
              <span>撤回理由</span>
              <textarea
                v-model="withdrawalReason"
                name="withdrawalReason"
                rows="4"
                placeholder="请说明撤回原因"
              />
            </label>
          </template>
          <footer>
            <button
              ref="cancelConfirmation"
              type="button"
              data-action="cancel-confirmation"
              @click="closeConfirmation"
            >
              取消
            </button>
            <button
              v-if="confirmationAction === 'DELETE_DRAFT'"
              class="is-danger"
              type="button"
              data-action="confirm-delete-draft"
              :disabled="actionPending"
              @click="confirmAction"
            >
              {{ actionPending ? '正在删除…' : '确认删除草稿' }}
            </button>
            <button
              v-else
              class="is-primary"
              type="button"
              data-action="confirm-withdrawal"
              :disabled="actionPending || !withdrawalReason.trim()"
              @click="confirmAction"
            >
              {{
                actionPending
                  ? '正在提交…'
                  : confirmationAction === 'REQUEST_WITHDRAWAL'
                    ? '确认提交申请'
                    : '确认撤回'
              }}
            </button>
          </footer>
        </section>
      </div>
    </template>
  </PortalLayout>
</template>

<style scoped>
.student-dashboard {
  display: grid;
  min-width: 0;
  gap: 1rem;
  grid-template-columns: minmax(0, 1fr);
}

/* 已取得资格时只作一行提示，不与论文列表争主次 */
.student-dashboard :deep(.eligibility[data-eligible='true']) {
  justify-content: flex-start;
  padding: 0;
  border: 0;
  background: none;
}
.student-dashboard :deep(.eligibility[data-eligible='true'] div) { flex: 0 1 auto; }
.student-dashboard :deep(.eligibility[data-eligible='true'] h2) { color: var(--color-success); font-size: 0.875rem; }
.student-dashboard :deep(.eligibility[data-eligible='true'] svg) { width: 1rem; height: 1rem; }

[data-action='refresh-eligibility'],
.existing-paper button,
.workspace-error button {
  min-height: var(--control-height);
  padding: 0 0.875rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-primary);
  font-size: 0.875rem;
  font-weight: 550;
  cursor: pointer;
  transition: border-color var(--duration-fast), background-color var(--duration-fast);
}
:is([data-action='refresh-eligibility'], .existing-paper button, .workspace-error button):hover:enabled {
  border-color: var(--color-border-hover);
  background: var(--color-surface-hover);
}
[data-action='refresh-eligibility']:disabled { color: var(--color-text-disabled); cursor: default; }

.eligibility-note,
.workspace-feedback,
.workspace-error,
.workspace-loading,
.existing-paper {
  margin: 0;
  padding: 0.75rem 1rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text-secondary);
  font-size: 0.875rem;
  line-height: 1.6;
}
.workspace-loading { padding-block: 2.5rem; text-align: center; }

.eligibility-note,
.workspace-error {
  border-color: var(--color-status-danger-border);
  background: var(--color-status-danger-bg);
  color: var(--color-status-danger-fg);
}

.workspace-feedback {
  border-color: var(--color-status-info-border);
  background: var(--color-status-info-bg);
  color: var(--color-status-info-fg);
}

.existing-paper,
.workspace-error {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1rem;
  align-items: center;
  justify-content: space-between;
}
.existing-paper > div { flex: 1 1 12rem; overflow-wrap: anywhere; }
.existing-paper strong { color: var(--color-text-strong); font-weight: 600; }
.existing-paper p,
.workspace-error p { margin: 0; }

.workspace-empty {
  display: grid;
  min-height: 15rem;
  place-items: center;
  align-content: center;
  gap: 0.5rem;
  padding: 2rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  text-align: center;
}
.workspace-empty > span { display: none; }
.workspace-empty h2 { margin: 0; font-size: 1rem; font-weight: 600; }
.workspace-empty p { margin: 0; color: var(--color-text-secondary); font-size: 0.875rem; }

.no-matches {
  margin: 0;
  padding: 2.5rem 1rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text-secondary);
  font-size: 0.875rem;
  text-align: center;
}
.no-matches button { min-height: 2rem; padding: 0 0.5rem; color: var(--color-primary); cursor: pointer; }
.no-matches button:hover { text-decoration: underline; text-underline-offset: 0.2em; }

.thesis-list { min-width: 0; }
.thesis-list > header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 0.625rem;
}
.thesis-list h2 { margin: 0; color: var(--color-text-strong); font-size: 1rem; font-weight: 600; }
.thesis-list > header small { color: var(--color-text-secondary); font-size: 0.8125rem; font-variant-numeric: tabular-nums; }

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
  width: min(28rem, 100%);
  max-height: calc(100dvh - 2rem);
  gap: 0.75rem;
  overflow: auto;
  padding: 1.25rem 1.5rem;
  border-radius: var(--radius-md);
  background: var(--color-bg);
  box-shadow: var(--shadow-lg);
  color: var(--color-text-body);
  font-size: 0.875rem;
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.action-dialog h2,
.action-dialog p { margin: 0; }
.action-dialog h2 { color: var(--color-text-strong); font-size: 1.125rem; font-weight: 600; }
.action-dialog > strong { color: var(--color-text-strong); font-weight: 600; }
.action-dialog label { display: grid; gap: 0.375rem; color: var(--color-text-body); font-weight: 550; }
.action-dialog textarea {
  width: 100%;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  color: var(--color-text-primary);
  font-weight: 400;
  resize: vertical;
}
.action-dialog textarea::placeholder { color: var(--color-text-tertiary); opacity: 1; }
.action-dialog textarea:hover { border-color: var(--color-border-hover); }
.action-dialog textarea:focus-visible { border-color: var(--color-focus); outline-offset: 0; }

.action-dialog footer { display: flex; gap: 0.5rem; justify-content: flex-end; margin-top: 0.5rem; }
.action-dialog button {
  min-height: var(--control-height);
  padding: 0 1rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text-body);
  font-weight: 550;
  cursor: pointer;
  transition: border-color var(--duration-fast), background-color var(--duration-fast);
}
.action-dialog button:hover:enabled { border-color: var(--color-border-hover); background: var(--color-surface-hover); }
.action-dialog button:is(.is-primary, .is-danger) { border-color: transparent; color: var(--color-text-inverse); }
.action-dialog .is-primary { background: var(--color-primary); }
.action-dialog .is-primary:hover:enabled { background: var(--color-primary-hover); }
.action-dialog .is-danger { background: var(--color-danger); }
.action-dialog .is-danger:hover:enabled { background: var(--color-danger-hover); }
.action-dialog button:disabled { opacity: 0.55; cursor: default; }

@media (max-width: 640px) {
  [data-action='refresh-eligibility'],
  .existing-paper button,
  .workspace-error button { min-height: 2.5rem; }
  .action-dialog footer button { flex: 1; min-height: 2.5rem; }
}
</style>
