<script setup lang="ts">
import QueueToolbar from '@/components/app/QueueToolbar.vue'
import ColumnPreferences from '@/components/app/ColumnPreferences.vue'
import { useColumnPreferences } from '@/composables/useColumnPreferences'
import { useTimeScope } from '@/composables/useTimeScope'
import { useOperationsDashboard } from '@/composables/useOperationsDashboard'
import type { StatusFilter } from '@/api/dashboard'
import { computed, onMounted, ref, watch, onBeforeUnmount } from 'vue'

import BlindRail from '@/components/app/BlindRail.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import { batchLabels } from '../batches'
import { progressFilters } from '../queueNavigation'
import { useRouter } from 'vue-router'
import ProgressTable from '../components/ProgressTable.vue'
import ScenarioStageRibbon from '@/components/app/ScenarioStageRibbon.vue'
import { useScenarioService } from '@/demo/serviceProvider'
import { schoolProgressList, type SchoolProgressList } from '@/api/dispatch'
import type { DemoScenarioSnapshot } from '@/demo/types'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'

import TaskProgressSummary from '../components/TaskProgressSummary.vue'

type GateStatus = 'PASS' | 'REVIEW_REQUIRED' | 'FAIL'
interface GateRow { id: string; title: string; anonymousId: string; status: GateStatus; finding: string }

const timeScope = useTimeScope()
const dashboard = useOperationsDashboard(false, timeScope)
const demoEnabled = import.meta.env.VITE_DEMO_MODE === 'true'
const service = demoEnabled ? useScenarioService() : null
const authStore = useAuthStore()
const preferences = useColumnPreferences('school-progress', 1, [
  { id: 'thesis', label: '论文题名', required: true, defaultVisible: true },
  { id: 'student', label: '学生', required: false, defaultVisible: true },
  { id: 'stage', label: '评审阶段', required: false, defaultVisible: true },
  { id: 'tasks', label: '任务化名与进度', required: false, defaultVisible: true },
  { id: 'actions', label: '操作', required: true, defaultVisible: true },
], () => demoEnabled ? null : authStore.user)
const router = useRouter()
const sendingId = ref('')
const notice = ref('')
const snapshot = ref<DemoScenarioSnapshot | null>(null)
const live = ref<SchoolProgressList | null>(null)
const gateRows: GateRow[] = [
  { id: 'thesis-0042', title: '面向复杂场景的多模态知识推理研究', anonymousId: 'HY-2026-0042', status: 'PASS', finding: '未检测到姓名、导师、致谢等身份信息' },
  { id: 'thesis-0048', title: '复杂系统中的知识发现与风险识别', anonymousId: 'HY-2026-0048', status: 'REVIEW_REQUIRED', finding: '页眉疑似包含学院简称，需人工确认' },
  { id: 'thesis-0053', title: '区域数字治理能力评价研究', anonymousId: 'HY-2026-0053', status: 'FAIL', finding: '致谢页包含导师姓名，必须替换匿名版' },
]
const gateLabels: Record<GateStatus, string> = { PASS: '检测通过', REVIEW_REQUIRED: '待人工复核', FAIL: '检测失败' }
const search = ref('')
const batch = ref('')
const follow = ref('')
const followOptions: Record<string, string> = { overdue: '已逾期', reassign: '待重新派单', AWAITING_SCHOOL: '待确认更正' }
const filterSummary = computed(() => [batches.value.get(batch.value), followOptions[follow.value]].filter(Boolean).join(' · '))
const batches = computed<Map<string, string>>(previous => {
  const labels = batchLabels(live.value?.items ?? [])
  // A status tab may have no papers in the selected batch. Keep that selection visible.
  const selected = previous?.get(batch.value)
  if (selected && !labels.has(batch.value)) labels.set(batch.value, selected)
  return labels
})
const filtered = computed(() => !!(search.value.trim() || batch.value || follow.value))
function clearFilters() {
  search.value = batch.value = follow.value = ''
}
const results = computed(() => {
  const q = search.value.trim().toLowerCase()
  return (live.value?.items ?? []).filter(r => {
    if (batch.value && r.review_batch?.id !== batch.value) return false
    if (follow.value === 'reassign' && !r.needs_reassignment) return false
    if (follow.value === 'overdue' && !r.tasks.some(t => t.deadline?.overdue)) return false
    if (follow.value === 'AWAITING_SCHOOL' && r.correction_state !== follow.value) return false
    return !q || [r.title, r.thesis_id, r.student_name, r.review_batch?.name, r.review_batch?.code, ...r.tasks.map(t => t.alias)]
      .some(value => value?.toLowerCase().includes(q))
  })
})

onMounted(async () => {
  if (demoEnabled && service) {
    snapshot.value = await service.loginAs('school_reviewer')
    return
  }
  if (authStore.user) {
    const saved = progressFilters.get(authStore.user)
    progressFilters.delete(authStore.user)
    if (saved && saved.detail === router.options.history.state.forward) {
      search.value = saved.search
      batch.value = saved.batch
      follow.value = saved.follow
    }
  }
  void dashboard.load()
  await loadProgress()
})

let listGeneration = 0
const listError = ref('')
async function loadProgress() {
  const request = ++listGeneration
  live.value = null; listError.value = ''; dashboard.resetList()
  try {
    const data = await schoolProgressList(...timeScope.request(), dashboard.status.value)
    if (request === listGeneration) {
      live.value = data
      dashboard.receiveList(data.filtered_count ?? data.items.length, data.as_of ?? timeScope.meta.value?.asOf ?? '')
    }
  } catch (err) {
    if (request === listGeneration) listError.value = err instanceof Error ? err.message : '进度加载失败，请重试'
  }
}

async function dispatch(row: GateRow) {
  if (!demoEnabled || !service || row.status !== 'PASS') return
  sendingId.value = row.id
  try {
    await service.confirmAnonymization()
    snapshot.value = await service.confirmDispatch()
    notice.value = `${row.anonymousId} 已确认送出，等待平台派单。`
  } finally { sendingId.value = '' }
}

watch([timeScope.scope, timeScope.identity, dashboard.status], ([scope, identity], [oldScope, oldIdentity]) => {
  if (demoEnabled) return
  if (scope !== oldScope || identity !== oldIdentity) {
    clearFilters()
    live.value = null
    listGeneration++
    if (authStore.user) void dashboard.load()
  }
  if (authStore.user) void loadProgress()
})
function showStatus(status: StatusFilter) {
  if (status === dashboard.status.value) void loadProgress()
  else void dashboard.drill(status)
}
onBeforeUnmount(() => {
  listGeneration++
  if (demoEnabled || !authStore.user || !filtered.value) return
  const to = router.currentRoute.value
  if (!to.query.thesis || !['/school/results', '/school/preparation'].includes(to.path)) return
  progressFilters.set(authStore.user, { detail: to.fullPath, search: search.value, batch: batch.value, follow: follow.value })
})
</script>

<template>
  <PortalLayout :menu-items="portalMenus('school_reviewer', demoEnabled)" active-path="/school/progress" :context-label="demoEnabled ? '学校端 · 海岳大学' : '学校端 · ' + (authStore.user?.tenantCode ?? '本校')" :user-name="authStore.user?.displayName ?? '王老师'">
    <div class="progress-page">
      <PageHeader v-if="demoEnabled" eyebrow="PAGE-005 · REVIEW PROGRESS" title="评审进度" description="查看已送出论文的任务化名与状态计数；学校侧不展示专家身份。" />
      <QueueToolbar v-else v-model="search" title="评审进度" search-label="查找已送出论文"
        placeholder="题名、编号、学生或批次" :time-scope="timeScope" refresh-label="刷新进度"
        :filter-summary="filterSummary" :busy="!live && !listError" @refresh="dashboard.load(); loadProgress()">
        <template #filters>
          <div class="progress-filters">
            <select v-model="batch" aria-label="送审批次">
              <option value="">全部批次</option>
              <option v-for="[id, label] in batches" :key="id" :value="id">{{ label }}</option>
            </select>
            <select v-model="follow" aria-label="跟进情况">
              <option value="">全部情况</option>
              <option v-for="(label, key) in followOptions" :key="key" :value="key">{{ label }}</option>
            </select>
          </div>
        </template>
        <ColumnPreferences v-if="authStore.user" :preferences="preferences" label="评审进度" />
      </QueueToolbar>
      <p v-if="timeScope.meta.value?.earlierPending" class="earlier-papers" role="status">
        本校一年前创建的论文中，还有 {{ timeScope.meta.value.earlierPending }} 篇待派或在评
        <RouterLink replace :to="{ query: { ...$route.query, time_scope: 'all', status_filter: undefined } }">查看全部时间和状态</RouterLink>
      </p>
      <p v-if="listError" class="work-note danger" role="alert">{{ listError }} <button type="button" @click="loadProgress">重新加载</button></p>
      <BlindRail v-if="demoEnabled" audience="本校论文、任务化名与进度数量" hidden-from="不展示专家姓名、手机号、邮箱和专家库详情" stage="学校确认送出" />
      <ScenarioStageRibbon v-if="demoEnabled && snapshot" :stage="snapshot.thesis.stage" :task-status="snapshot.thesis.taskStatus" :bill-status="snapshot.thesis.billStatus" />
      <TaskProgressSummary v-if="demoEnabled" :waiting="6" :reviewing="12" :completed="28" :overdue="2" />
      <TaskProgressSummary v-else live :active="dashboard.status.value"
        :data="dashboard.data.value" :loading="dashboard.loading.value" :error="dashboard.error.value"
        :list-count="dashboard.listCount.value" :list-as-of="dashboard.listAsOf.value" :changed="dashboard.changed.value"
        :matches="filtered && dashboard.listCount.value != null ? results.length : undefined"
        @filter="showStatus" @retry="dashboard.load">
        <RouterLink class="statistics-link" to="/school/statistics">按送出日期查看学院与学科统计 →</RouterLink>
      </TaskProgressSummary>
      <p v-if="notice" class="dispatch-notice" role="status">{{ notice }}</p>
      <section v-if="demoEnabled" class="gate-list" aria-labelledby="gate-title">
        <header><div><span>ANONYMIZATION GATE</span><h2 id="gate-title">匿名化门禁</h2></div><small>通过也需学校最终确认后送出</small></header>
        <article v-for="row in gateRows" :key="row.id" :data-anonymization="row.status">
          <div class="gate-list__paper"><strong>{{ row.title }}</strong><code>{{ row.anonymousId }}</code></div>
          <StatusTag :status="row.status === 'FAIL' ? 'FAILED' : row.status" :label="gateLabels[row.status]" />
          <p>{{ row.finding }}</p>
          <button v-if="row.status === 'REVIEW_REQUIRED'" type="button" class="quiet">人工复核后处理</button>
          <button v-else type="button" class="primary" :disabled="row.status === 'FAIL' || sendingId === row.id" @click="dispatch(row)">
            {{ row.status === 'FAIL' ? '替换材料后再送出' : sendingId === row.id ? '正在送出…' : '确认送出' }}
          </button>
        </article>
      </section>
      <section v-if="demoEnabled" class="task-aliases" aria-labelledby="task-title">
        <header><span>TASK VIEW</span><h2 id="task-title">已送出任务</h2></header>

          <div><code>任务 A-042-01</code><span>评阅中 · 剩余 8 天</span><button type="button">发送催审提醒</button></div>
          <div><code>任务 A-031-02</code><span>已完成 · 等待结果汇总</span><button type="button">查看进度</button></div>
      </section>
      <section v-else aria-label="已送出任务" class="progress">
        <div v-if="listError && dashboard.status.value!=='ALL'" class="work-empty"><button @click="showStatus('ALL')">查看全部状态</button></div>
        <p v-if="!live && !listError" class="work-empty" role="status">正在加载任务列表…</p>
        <p v-else-if="live && !results.length && filtered" class="work-empty">没有符合条件的论文 <button data-clear-search @click="clearFilters">清除筛选</button></p>
        <p v-else-if="live && !live.items.length" class="work-empty">当前范围暂无符合条件的论文或任务</p>
        <ProgressTable v-else-if="live" :columns="preferences.visibleColumns.value" :rows="results" :batches="batches" />
      </section>
    </div>
  </PortalLayout>
</template>

<style scoped>
.progress-page { display:grid; grid-template-columns:minmax(0,1fr); gap:clamp(.5rem,1vw,.85rem); }
.progress .work-empty button { color:var(--color-primary); font-weight:550; text-decoration:underline; text-underline-offset:.2em; cursor:pointer; }
.statistics-link { display:inline-block; padding-block:.4rem; color:var(--color-primary); font-weight:550; }
.statistics-link:hover { text-decoration:underline; text-underline-offset:.25em; }
.progress-filters { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:.6rem; width:clamp(15rem,25vw,19rem); }
.progress-filters select { text-overflow:ellipsis; }
@media (max-width:820px) { .progress-filters { width:100%; flex-basis:100%; } }

/* 仅演示模式 */
.dispatch-notice { margin:0; padding:.7rem .85rem; border:1px solid var(--color-status-success-border); border-radius:var(--radius-sm); background:var(--color-status-success-bg); color:var(--color-status-success-fg); font-size:.75rem; }
.gate-list, .task-aliases { border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); }
.gate-list > header, .task-aliases > header { display:flex; align-items:center; justify-content:space-between; padding:.8rem 1rem; border-bottom:1px solid var(--color-border); }
.gate-list header span, .task-aliases header span { color:var(--color-text-secondary); font-family:var(--font-data); font-size:.75rem; }
.gate-list h2, .task-aliases h2 { margin:.15rem 0 0; color:var(--color-text-strong); font-size:1rem; font-weight:600; }
.gate-list header small { color:var(--color-text-secondary); font-size:.75rem; }
.gate-list article, .task-aliases > div { display:grid; align-items:center; gap:1rem; padding:.75rem 1rem; border-bottom:1px solid var(--color-border-subtle); font-size:.8125rem; }
.gate-list article { grid-template-columns:minmax(18rem,1.4fr) 8rem minmax(15rem,1fr) auto; }
.task-aliases > div { grid-template-columns:minmax(14rem,1.2fr) 1fr auto; }
.gate-list article:last-child, .task-aliases > div:last-child { border-bottom:0; }
.gate-list__paper :is(strong,code) { display:block; }
.gate-list__paper strong { color:var(--color-text-strong); }
.gate-list__paper code { margin-top:.2rem; color:var(--color-text-secondary); font-family:var(--font-data); font-size:.75rem; }
.gate-list article p { margin:0; color:var(--color-text-secondary); line-height:1.5; }
.gate-list button, .task-aliases button { min-height:2.25rem; padding:.35rem .65rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); color:var(--color-text-body); font-weight:550; cursor:pointer; }
.gate-list .primary { border-color:var(--color-primary); background:var(--color-primary); color:var(--color-text-inverse); }
.gate-list .primary:disabled { border-color:var(--color-border); background:var(--color-fill); color:var(--color-text-disabled); cursor:not-allowed; }
.gate-list .quiet { border-color:var(--color-status-warning-border); background:var(--color-status-warning-bg); color:var(--color-status-warning-fg); }
.task-aliases code { color:var(--color-primary); font-family:var(--font-data); font-size:.75rem; }
.task-aliases span { color:var(--color-text-secondary); }
@media (max-width:900px) { .gate-list article, .task-aliases > div { grid-template-columns:1fr; } }
</style>
