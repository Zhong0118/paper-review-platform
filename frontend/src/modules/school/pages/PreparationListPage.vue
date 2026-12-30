<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import { schoolBackLabel } from '../queueNavigation'
import { ArrowDown, ArrowLeft, ArrowRight, Refresh, Search } from '@element-plus/icons-vue'
import SchoolReviewDesk from '../components/SchoolReviewDesk.vue'
import { actionGroup, canPerform, fileBinding, needsReason, type Command, type ReviewDraft } from '../preparation'
import { usePreparationList } from '../usePreparationList'
import { checkSensitiveThesis } from '@/api/sensitiveChecks'
import type { ThesisDetail } from '@/api/theses'
import TimeScopeSelect from '@/components/app/TimeScopeSelect.vue'
import { useTimeScope } from '@/composables/useTimeScope'
import { computed, nextTick, onMounted, ref, watch, onBeforeUnmount } from 'vue'

import BlindRail from '@/components/app/BlindRail.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import { useScenarioService } from '@/demo/serviceProvider'
import { confirmAnonymization, getSchoolThesis, listSchoolTheses, terminateThesis } from '@/api/schoolReview'
import { isAccessDenied, isConflict } from '@/api/errors'
import { confirmDispatch } from '@/api/dispatch'
import { toSchoolRow, type SchoolRow } from '@/api/adapters'
import type { BatchImportRow, SchoolSubmissionInput } from '@/demo/types'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'

import AnonymizationCheckPanel from '../components/AnonymizationCheckPanel.vue'
import BatchImportPreview from '../components/BatchImportPreview.vue'
import SchoolSubmissionDrawer from '../components/SchoolSubmissionDrawer.vue'
import SchoolThesisTable from '../components/SchoolThesisTable.vue'

const route = useRoute(), router = useRouter()
const target = computed(() => route?.query.thesis)
const targeted = computed(() => target.value !== undefined)
const backLabel = computed(() => targeted.value ? schoolBackLabel(router) : '')
const timeScope = useTimeScope()
const demoEnabled = import.meta.env.VITE_DEMO_MODE === 'true'
const service = demoEnabled ? useScenarioService() : null
const selectedId = ref('')
const selectedDetail = ref<ThesisDetail | null>(null)
const drafts = new Map<string, ReviewDraft>()
const draft = ref<ReviewDraft>()
const lastViewed = ref('')
let listScroll = 0
const notice = ref('')
const noticeTone = ref<'success' | 'warning' | 'danger'>('success')
const authStore = useAuthStore()
const rows = ref<SchoolRow[]>([])
const loading = ref(!demoEnabled)
const loadError = ref('')
const detailError = ref('')
const batchRows = ref<BatchImportRow[]>([])
const drawerOpen = ref(false)
const batchOpen = ref(false)
const saving = ref(false)
const refreshing = ref(false)
const { work, query, batch, flagged, ascending, page, batches, counts, filtered, pages, displayed, automatic, reset, locate } =
  usePreparationList(rows, demoEnabled)
const filtersOpen = ref(false)
const moreStates: Record<string, string> = {
  sent: '已送出待派单', draft: '学生草稿', UNDER_REVIEW: '评阅中',
  results: '待发布结果', COMPLETED: '已完成', TERMINATED: '已终止',
}
const filterSummary = computed(() => [
  timeScope.scope.value === 'past_year' && '近一年创建',
  batches.value.get(batch.value), moreStates[work.value], flagged.value && '只看需复核',
].filter(Boolean).join(' · '))
const peers = computed(() => {
  const detail = selectedDetail.value
  if (!detail || targeted.value) return []
  const group = actionGroup(toSchoolRow(detail))
  const items = filtered.value.filter(row => actionGroup(row) === group)
  return items.some(row => row.id === detail.id) ? items : []
})
const position = computed(() => peers.value.findIndex(row => row.id === selectedId.value))
function move(direction: number) {
  const row = peers.value[position.value + direction]
  if (position.value >= 0 && row) void openDetail(row.id)
}
function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && selectedId.value && !event.defaultPrevented && !event.isComposing) void backToList()
}

function hasUnsubmittedText() {
  return Array.from(drafts.values()).some(d => d.PASS.trim() || d.REJECT.trim() || d.terminate.trim())
}
const removeGuard = !demoEnabled && router?.beforeEach((to, from) =>
  to.path === from.path || (!saving.value && (!hasUnsubmittedText() || window.confirm('还有未提交的核验说明或理由，确定放弃并离开送审准备吗？'))),
)
function beforeUnload(event: BeforeUnloadEvent) {
  if (saving.value || hasUnsubmittedText()) { event.preventDefault(); event.returnValue = '' }
}

onMounted(async () => {
  if (demoEnabled && service) {
    await service.loginAs('school_reviewer')
    rows.value = await service.listSchoolTheses()
    return
  }
  document.addEventListener('keydown', onKey)
  window.addEventListener('beforeunload', beforeUnload)
  await loadRealRows()
})

let listGeneration = 0
let selection = 0
function clearSelection(id = '') {
  selection++
  selectedId.value = id
  refreshing.value = false
  selectedDetail.value = null
  detailError.value = ''
  draft.value = undefined
  notice.value = ''
  saving.value = false
}

function closeUnavailablePaper() {
  drafts.delete(selectedId.value)
  clearSelection(selectedId.value)
  detailError.value = '稿件或查看权限已变更，请重新核对。'
}

async function backToList() {
  if (saving.value) return
  if (backLabel.value) return router.back()
  if (targeted.value) {
    await router.replace({ path:'/school/preparation', query:{time_scope:timeScope.scope.value} })
    return
  }
  const id = selectedId.value
  const refresh = !!detailError.value
  clearSelection()
  if (refresh) await loadRealRows()
  locate(id)
  await nextTick()
  document.documentElement.scrollTop = listScroll
  const buttons = Array.from(document.querySelectorAll<HTMLElement>('[data-view-id]'))
  const trigger = buttons.find(button => button.dataset.viewId === id) ?? document.querySelector<HTMLElement>('.intake .tabs [aria-pressed="true"], [data-work-filter]')
  trigger?.focus()
}

async function openDetail(id: string) {
  if (demoEnabled || saving.value) return
  if (!selectedId.value) listScroll = document.documentElement.scrollTop
  if (selectedDetail.value?.id === id) {
    selection++
    refreshing.value = true
    notice.value = ''
  } else clearSelection(id)
  lastViewed.value = id
  const request = selection
  try {
    const detail = await getSchoolThesis(id)
    if (request !== selection) return
    if (detail.id !== id) return closeUnavailablePaper()
    const key = [detail.version, fileBinding(detail), detail.anonymization.report_id].join(':')
    const previous = drafts.get(id)
    draft.value = previous?.key === key ? previous : {key, PASS:'',REJECT:'',terminate:''}
    for (const action of ['PASS', 'REJECT', 'terminate'] as const) {
      if (!canPerform(detail, action)) draft.value[action] = ''
    }
    if (draft.value.decision && !canPerform(detail,draft.value.decision)) draft.value.decision = undefined
    if (!canPerform(detail,'REJECT') && canPerform(detail,'PASS')) draft.value.decision = 'PASS'
    drafts.set(id, draft.value)
    selectedDetail.value = detail
  } catch (error) {
    if (request !== selection) return
    if (isAccessDenied(error)) return closeUnavailablePaper()
    clearSelection(id)
    detailError.value = error instanceof Error ? error.message : '论文加载失败，请重试'
  } finally {
    if (request === selection) refreshing.value = false
  }
}

async function loadRealRows() {
  const request = ++listGeneration
  const reopen = selectedId.value
  clearSelection()
  loading.value = !targeted.value
  loadError.value = ''
  if (targeted.value) {
    if (typeof target.value !== 'string' || !/^[\w-]+$/.test(target.value)) {
      loadError.value = '论文链接无效，请返回完整列表'
      return
    }
    await openDetail(target.value)
    return
  }
  try {
    const items = await listSchoolTheses(...timeScope.request())
    if (request !== listGeneration) return
    rows.value = items.map(toSchoolRow)
    if (!batches.value.has(batch.value)) batch.value = ''
    if (reopen && rows.value.some(row => row.id === reopen)) {
      loading.value = false
      await openDetail(reopen)
    }
  } catch (error) {
    if (request !== listGeneration) return
    if (isAccessDenied(error)) drafts.clear()
    loadError.value = error instanceof Error ? error.message : '加载失败，请重试。'
  } finally {
    if (request === listGeneration) loading.value = false
  }
}

async function runCommand(action: Command) {
  const detail = selectedDetail.value
  if (!detail || !draft.value || saving.value || refreshing.value) return
  const { id, version } = detail
  if (!canPerform(detail,action)) return
  const reason = action === 'check' || action === 'dispatch' ? '' : draft.value[action].trim()
  if (needsReason(detail,action) && !reason) return
  if (action === 'terminate' && !window.confirm(`确认永久终止“${detail.current_version?.title}”？未完成专家任务将取消，历史记录保留。`)) return
  const request = selection
  const options = { idempotencyKey: crypto.randomUUID(), handlesConflict: true }
  saving.value = true
  notice.value = ''
  let conflict = false
  try {
    if (action === 'check') {
      const file = detail.current_version?.files.find(f => f.purpose === 'anonymous')
      if (!file) throw new Error('当前版本缺少匿名稿')
      await checkSensitiveThesis(id, { expected_version: version, file_id: file.file_id }, true)
    } else if (action === 'dispatch') {
      await confirmDispatch(id, version, options)
    } else if (action === 'terminate') {
      await terminateThesis(id, {
        version, reason,
        ...(detail.stage === 'DRAFT' && { expected_content_revision: detail.current_version?.content_revision }),
      }, options)
    } else if (action === 'PASS') {
      const reportId = detail.anonymization.report_id
      if (!reportId) return
      await confirmAnonymization(id, { decision: action, version, reason, expected_report_id: reportId }, options)
    } else {
      const reportId = draft.value.returnReportId
      await confirmAnonymization(id, { decision: action, version, reason,
        ...(reportId && { expected_report_id: reportId }) }, options)
    }
  } catch (error) {
    if (request === selection && isAccessDenied(error)) {
      closeUnavailablePaper()
      return
    }
    conflict = isConflict(error)
    if (!conflict) {
      if (request === selection) {
        notice.value = error instanceof Error ? error.message : '操作失败，请重试'
        noticeTone.value = 'danger'
      }
      return
    }
  } finally {
    if (request === selection) saving.value = false
  }
  if (request !== selection) return
  drafts.delete(id)
  const reload = loadRealRows()
  const generation = listGeneration
  await reload
  if (generation !== listGeneration) return
  noticeTone.value = conflict ? 'warning' : 'success'
  if (conflict) {
    if (selectedDetail.value?.id === id) notice.value = '论文或检测报告已变化，请重新核对后再操作'
    return
  }
  const result = {
    check: '已重新检测匿名稿', PASS: '已通过匿名核验', REJECT: '已退回，等待学生修改并重新提交',
    dispatch: '已确认送出', terminate: '已终止送审，未完成任务已取消',
  }[action]
  const receipt = `论文 ${id.slice(0, 8)} ${result}。`
  if (loadError.value) loadError.value = receipt + loadError.value
  else if (selectedId.value === id && detailError.value) detailError.value = receipt + detailError.value
  else if (selectedDetail.value?.id === id) notice.value = action === 'PASS' ? result + '，请确认送出' : result
}

async function submitForStudent(input: SchoolSubmissionInput) {
  if (!demoEnabled || !service) return
  saving.value = true
  try {
    await service.submitThesisAsSchool(input)
    rows.value = await service.listSchoolTheses()
    drawerOpen.value = false
  } finally { saving.value = false }
}

async function showBatchPreview() {
  if (!demoEnabled || !service) return
  batchRows.value = await service.previewBatchImport()
  batchOpen.value = true
}
watch([timeScope.scope, timeScope.identity, target, () => authStore.sessionVersion], ([, identity,, session], [, oldIdentity,, oldSession]) => {
  if (demoEnabled) return
  listGeneration++; rows.value = []; clearSelection()
  if (identity !== oldIdentity || session !== oldSession) drafts.clear()
  reset(); lastViewed.value = ''
  if (authStore.user) void loadRealRows()
})
onBeforeUnmount(() => {
  listGeneration++; selection++; drafts.clear()
  if (removeGuard) removeGuard()
  document.removeEventListener('keydown', onKey)
  window.removeEventListener('beforeunload', beforeUnload)
})
</script>

<template>
  <PortalLayout :menu-items="portalMenus('school_reviewer', demoEnabled)" active-path="/school/preparation"
    :focused="!!selectedId" :context-label="demoEnabled ? '学校端 · 海岳大学' : '学校端 · ' + (authStore.user?.tenantCode ?? '本校')" :user-name="authStore.user?.displayName ?? undefined">
    <section v-if="!targeted && !loadError && !loading" v-show="!selectedId" class="intake"
      :class="{ foldable: !demoEnabled, collapsed: !demoEnabled && !filtersOpen }" aria-label="学校论文列表">
      <template v-if="demoEnabled">
        <PageHeader title="送审准备" eyebrow="学校端" description="学校可直接提交，无需学生再次确认；学生仍可在“我的论文”查看学校代传记录。">
          <template #actions>
            <button data-action="open-school-submission" @click="drawerOpen = true">单篇代传</button>
            <button data-action="open-batch-preview" @click="showBatchPreview">批量导入</button>
          </template>
        </PageHeader>
        <BlindRail audience="本校学生身份、原始论文与匿名材料" hidden-from="专家身份与专家联系方式" stage="材料准备与匿名核验" />
        <AnonymizationCheckPanel :pass="18" :review-required="3" :failed="1" />
      </template>
      <header class="toolbar">
        <h1 v-if="!demoEnabled">送审准备</h1>
        <label class="search"><Search /><input v-model="query" aria-label="搜索论文" type="search" placeholder="题名、编号、姓名" title="按题名、编号、姓名、学号或专业搜索" /></label>
        <button v-if="!demoEnabled" type="button" data-filter-toggle :aria-expanded="filtersOpen" @click="filtersOpen = !filtersOpen">
          筛选 <ArrowDown aria-hidden="true" />
        </button>
        <div class="list-options">
          <select v-model="batch" aria-label="送审批次" data-batch-filter>
            <option value="">全部批次</option>
            <option v-for="[id, name] in batches" :key="id" :value="id">{{ name }}</option>
          </select>
          <TimeScopeSelect v-if="!demoEnabled" compact :model-value="timeScope.scope.value" :meta="timeScope.meta.value" @update:model-value="timeScope.setScope" />
          <button v-if="!demoEnabled" type="button" class="refresh" title="刷新列表" aria-label="刷新列表" @click="loadRealRows"><Refresh /></button>
        </div>
        <p v-if="!demoEnabled && !filtersOpen && filterSummary" data-filter-summary>{{ filterSummary }}</p>
      </header>
      <SchoolThesisTable :live="!demoEnabled" :preference-identity="demoEnabled ? null : authStore.user"
        :rows="displayed" :ascending="ascending" :current="lastViewed" @sort="ascending = !ascending" @select="openDetail">
        <template #filters>
          <div class="tabs" aria-label="办理状态">
            <button v-for="item in counts" :key="item.id" :aria-pressed="work === item.id" @click="work=item.id">
              {{ item.label }}<b>{{ item.count }}</b>
            </button>
          </div>
          <label class="risk"><input type="checkbox" v-model="flagged">只看需复核</label>
          <select :value="counts.some(c=>c.id===work) ? '' : work" aria-label="更多办理状态" data-work-filter
            @change="work=($event.target as HTMLSelectElement).value">
            <option value="" disabled>更多状态</option>
            <option v-for="item in counts" :key="item.id" :value="item.id">{{ item.label }}</option>
            <option v-for="(label, key) in moreStates" :key="key" :value="key">{{ label }}</option>
          </select>
        </template>
      </SchoolThesisTable>
      <div v-if="!filtered.length" class="empty" role="status">
        {{ !rows.length ? '当前时间范围暂无论文' : work === 'school' && !flagged && !query && !batch ? '暂无待我办理的论文' : '没有符合条件的论文' }}
        <button v-if="rows.length" @click="reset();work='all'">查看全部论文</button>
        <button v-if="timeScope.scope.value !== 'all'" @click="timeScope.setScope('all')">查看全部时间</button>
      </div>
      <footer v-if="!demoEnabled">
        <span aria-live="polite">共 {{ filtered.length }} 篇</span>
        <details>
          <summary>匿名核验统计</summary>
          <p>按时间范围内每篇论文最近一次自动检测统计，含旧稿，不代表当前版本已通过。筛选不改变统计。</p>
          <AnonymizationCheckPanel v-bind="automatic" />
        </details>
        <div v-if="pages > 1" class="pager">
          <button :disabled="page<=1" aria-label="上一页" @click="page--"><ArrowLeft /></button>
          {{ page }} / {{ pages }}
          <button :disabled="page>=pages" aria-label="下一页" @click="page++"><ArrowRight /></button>
        </div>
      </footer>
    </section>
    <div v-if="loading" class="queue-state" role="status">正在加载论文…</div>
    <div v-else-if="loadError" class="queue-state failed" role="alert">
      <span>{{ loadError }}</span> <button v-if="targeted" @click="backToList">{{ backLabel || '返回完整列表' }}</button>
      <button v-else data-action="reload-preparation" @click="loadRealRows">重新加载</button>
    </div>
    <SchoolReviewDesk v-else-if="selectedId" :key="selectedId" :detail="selectedDetail" :draft="draft" :error="detailError"
      :position="position" :total="peers.length" :saving="saving" :refreshing="refreshing" :notice="notice" :notice-tone="noticeTone" :targeted="targeted" :back-label="backLabel"
      @back="backToList" @move="move" @reload="openDetail(selectedId)" @command="runCommand" @unavailable="closeUnavailablePaper" />
    <BatchImportPreview v-if="batchOpen" :rows="batchRows" />
    <SchoolSubmissionDrawer v-if="drawerOpen" :saving="saving" @close="drawerOpen = false" @submit="submitForStudent" />
  </PortalLayout>
</template>

<style scoped>
.intake { min-width:0; color:var(--color-text-body); font-size:.875rem; }
.toolbar, .tabs, .search, button:not([data-filter-toggle]), .risk, footer, .pager { display:flex; align-items:center; gap:.5rem; }
.toolbar { margin-bottom:.75rem; flex-wrap:wrap; }
.list-options { display:contents; }
.toolbar h1 { margin-right:auto; color:var(--color-text-strong); font-size:var(--text-h1); font-weight:600; line-height:1.4; }
.toolbar select, .search, .refresh, [data-filter-toggle] { height:var(--control-height); padding:0 .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); transition:border-color var(--duration-fast); }
.toolbar :is(select,.search,.refresh,[data-filter-toggle]):hover { border-color:var(--color-border-hover); }
.toolbar select { max-width:17rem; }
.toolbar :deep(.compact select) { height:var(--control-height); border-color:var(--color-border-strong); border-radius:var(--radius-sm); }
.toolbar :deep(.compact p) { color:var(--color-warning); }
.toolbar :deep(.compact p span) { color:var(--color-text-secondary); }
.search { width:min(17rem,100%); }
.toolbar .search:focus-within { border-color:var(--color-focus); outline:2px solid var(--color-focus); }
.search input { outline:none; min-width:0; flex:1; }
.search input::placeholder { color:var(--color-text-tertiary); opacity:1; }
svg { flex-shrink:0; width:1rem; height:1rem; color:var(--color-text-tertiary); }
button, select, summary, .risk { cursor:pointer; }
button:disabled { color:var(--color-text-disabled); cursor:default; }
button:hover:enabled, summary:hover { color:var(--color-primary); }
.tabs { gap:clamp(1rem,2vw,1.75rem); margin-right:auto; }
.tabs button { height:2.75rem; color:var(--color-text-secondary); font-size:.875rem; gap:.4rem; white-space:nowrap; transition:color var(--duration-fast); }
.tabs button:focus-visible { outline-offset:-2px; }
.tabs b { min-width:1.35rem; padding:.05rem .35rem; border-radius:var(--radius-xs); background:var(--color-status-neutral-bg); color:var(--color-status-neutral-fg); font-size:.75rem; font-weight:600; line-height:1.25rem; text-align:center; font-variant-numeric:tabular-nums; }
.tabs [aria-pressed=true] { color:var(--color-primary); font-weight:600; box-shadow:inset 0 -2px var(--color-primary); }
.tabs [aria-pressed=true] b { background:var(--color-primary); color:var(--color-text-inverse); }
.risk, [data-work-filter], footer { color:var(--color-text-secondary); font-size:.8125rem; }
.risk { min-height:2rem; }
.risk input { width:1rem;height:1rem;accent-color:var(--color-primary); }
[data-work-filter] { max-width:9rem; height:2rem; padding:0 .35rem; border-radius:var(--radius-sm); }
[data-work-filter]:hover { color:var(--color-primary); }
.empty { padding:3rem 1rem; color:var(--color-text-secondary); line-height:1.7; text-align:center; }
.empty button { display:inline-flex; min-height:2.25rem; padding:0 .5rem; color:var(--color-primary); font-weight:550; }
footer { gap:1.25rem; align-items:baseline; margin:1rem 0; flex-wrap:wrap; font-variant-numeric:tabular-nums; }
details { max-width:30rem; }
details p { margin:.75rem 0; line-height:1.6; }
.pager { margin-left:auto; }
.pager button { justify-content:center; width:2rem; height:2rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); }
.pager button:hover:enabled { border-color:var(--color-border-hover); }
.queue-state { display:flex; flex-wrap:wrap; align-items:center; gap:.5rem 1rem; padding:.75rem 1rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); color:var(--color-text-secondary); font-size:.875rem; }
.queue-state.failed { color:var(--color-status-danger-fg); background:var(--color-status-danger-bg); border-color:var(--color-status-danger-border); }
.queue-state button { min-height:2.25rem; padding:0 .875rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); color:var(--color-primary); font-weight:550; }
@media(max-width:1100px) {
  .toolbar h1 { font-size:1.25rem; }
  .tabs { flex:1 1 100%; overflow:auto; scrollbar-width:none; }
  .intake :deep(.table-controls) { padding-bottom:.5rem; }
}
@media(max-width:820px) {
  .toolbar { display:grid; grid-template-columns:minmax(0,1fr) minmax(7.5rem,1fr) 2.5rem; margin-bottom:.25rem; gap:.5rem; }
  .foldable .toolbar { grid-template-columns:auto minmax(0,1fr) auto; }
  .foldable .toolbar .search { grid-column:2; width:100%; }
  .foldable:not(.collapsed) .list-options { display:grid; grid-column:1/-1; grid-template-columns:1fr 1fr 2.5rem; gap:.5rem; }
  .foldable .toolbar :deep(.compact) { display:contents; }
  .foldable .toolbar :deep(.compact p) { grid-column:1/-1; order:1; }
  .collapsed [data-batch-filter], .collapsed :deep(.compact select), .collapsed .refresh,
  .collapsed [data-work-filter], .collapsed .risk, .collapsed :deep(.column-preferences) { display:none; }
  .toolbar h1 { flex:0 0 auto; width:auto; }
  .toolbar .search { grid-column:2/-1; min-width:0; width:min(calc(100vw - 8rem),23rem); justify-self:end; }
  .toolbar select { min-width:0; max-width:100%; }
  .toolbar .refresh { justify-content:center; padding:0; }
  .toolbar :is(select,.search,.refresh,[data-filter-toggle]) { height:2.5rem; }
  .search input { width:0; }
  .toolbar :deep(.compact select) { width:100%; height:2.5rem; }
  .tabs { gap:1rem; justify-content:space-between; }
  .intake :deep(.table-controls) { gap:.5rem; }
  .collapsed :deep(.table-controls) { padding-bottom:0; }
  .risk { min-height:2.5rem; }
  .pager button { width:2.5rem; height:2.5rem; }
  footer { gap:.75rem; }
}
@media(max-width:640px) {
  .toolbar h1 { font-size:1.125rem; }
}
</style>
