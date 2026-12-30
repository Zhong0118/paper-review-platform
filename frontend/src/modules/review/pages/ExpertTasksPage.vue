<script setup lang="ts">
import AcceptTaskDialog from '../components/AcceptTaskDialog.vue'
import QueueToolbar from '@/components/app/QueueToolbar.vue'
import { useTimeScope } from '@/composables/useTimeScope'
import { computed, defineAsyncComponent, nextTick, onMounted, ref, watch, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import BlindRail from '@/components/app/BlindRail.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import { useScenarioService } from '@/demo/serviceProvider'
import { listExpertTasks } from '@/api/expertTasks'
import { toExpertTask, type ExpertTaskItem } from '../task'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'
import ExpertTaskTable from '../components/ExpertTaskTable.vue'

const router = useRouter()
const authStore = useAuthStore()
const timeScope = useTimeScope()
const demoEnabled = import.meta.env.VITE_DEMO_MODE === 'true'
const ExpertDemoScenarioController = demoEnabled
  ? defineAsyncComponent(() => import('@/modules/expert-management/components/ExpertDemoScenarioController.vue'))
  : null
const service = demoEnabled ? useScenarioService() : null
const demoDialogOpen = ref(false)

const tabs: Array<{ value: string; label: string; matcher: (t: ExpertTaskItem) => boolean }> = [
  {
    value: 'INVITED',
    label: '待接受',
    matcher: (t) => t.status === 'INVITED',
  },
  {
    value: 'IN_REVIEW',
    label: '评阅中',
    matcher: (t) => t.status === 'IN_REVIEW',
  },
  {
    value: 'SUBMITTED',
    label: '已完成',
    matcher: (t) => t.status === 'SUBMITTED',
  },
  {
    value: 'REJECTED',
    label: '已拒绝',
    matcher: (t) => t.status === 'REJECTED',
  },
  {
    value: 'CANCELLED',
    label: '已撤销',
    matcher: (t) => t.status === 'CANCELLED',
  },
  {
    value: 'CORRECTION_PENDING',
    label: '需要更正',
    matcher: (t) => t.correctionPending === true,
  },
]

const tasks = ref<ExpertTaskItem[]>([])
const loading = ref(true)
const activeTab = ref('INVITED')
const error = ref('')

// 接单确认对话框状态
const acceptTarget = ref<ExpertTaskItem | null>(null)
const changedInvitation = ref('')
const invitationNotice = ref<HTMLElement>()

const currentGroup = computed(() => tabs.find((tab) => tab.value === activeTab.value) ?? tabs[0])
const search = ref('')
const follow = ref('')
const columnTools = ref<HTMLElement>()
const taskTable = ref<InstanceType<typeof ExpertTaskTable>>()
function matchesFollow(task: ExpertTaskItem) {
  if (!follow.value) return true
  if (follow.value === 'overdue') return task.overdue && ['INVITED', 'IN_REVIEW'].includes(task.status)
  return task.status === 'IN_REVIEW' && task.extensionStatus === follow.value
}
const matchingTasks = computed(() => {
  const term = search.value.trim().toLowerCase()
  return tasks.value.filter(task => matchesFollow(task) && (!term ||
    [task.anonymousId, task.anonymousTitle].join(' ').toLowerCase().includes(term)))
})
const visibleTasks = computed(() => matchingTasks.value.filter(currentGroup.value.matcher))

function selectMatchingGroup() {
  if (visibleTasks.value.length) return
  const group = tabs.find(tab => matchingTasks.value.some(tab.matcher))
  if (group) activeTab.value = group.value
}
watch([search, follow], selectMatchingGroup)

const tabCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const tab of tabs) {
    counts.set(tab.value, matchingTasks.value.filter(tab.matcher).length)
  }
  return counts
})

let listGeneration = 0
async function loadTasks(changedTaskId?: string) {
  const request = ++listGeneration
  loading.value = true; error.value = ''
  changedInvitation.value = ''
  if (!changedTaskId) tasks.value = []
  try {
    const loaded = demoEnabled && service
      ? await service.listExpertTasks({ own: true })
      : (await listExpertTasks(...timeScope.request())).map(toExpertTask)
    if (request !== listGeneration) return
    tasks.value = loaded
    // Keep the submitted request and its confirmation visible after it changes group.
    const changed = changedTaskId && loaded.find(task => task.id === changedTaskId)
    if (changed && !matchesFollow(changed)) follow.value = ''
    selectMatchingGroup()
  } catch (err) {
    if (request !== listGeneration) return
    error.value = err instanceof Error ? err.message : '任务列表加载失败。'
  } finally {
    if (request === listGeneration) loading.value = false
  }
}

onMounted(loadTasks)

function selectTab(value: string) {
  activeTab.value = value
}

async function refreshInvitation() {
  const original = acceptTarget.value
  acceptTarget.value = null
  const reload = loadTasks()
  const generation = listGeneration
  await reload
  if (generation !== listGeneration || error.value || !original) return
  const updated = matchingTasks.value.find(task => task.id === original.id)
  const group = updated && tabs.find(tab => tab.matcher(updated))
  if (group) activeTab.value = group.value
  changedInvitation.value = original.anonymousId
  await nextTick()
  invitationNotice.value?.focus()
}

watch([timeScope.scope, timeScope.identity], () => {
  if (demoEnabled) return
  search.value = follow.value = ''
  acceptTarget.value = null
  changedInvitation.value = ''
  if (authStore.user) void loadTasks()
  else { listGeneration++; tasks.value = [] }
})
onBeforeUnmount(() => { listGeneration++ })
</script>

<template>
  <PortalLayout
    :menu-items="portalMenus('expert', demoEnabled)"
    active-path="/expert/tasks"
    context-label="专家端 · 双盲评阅"
    :user-name="useAuthStore().user?.displayName ?? '周明远教授'"
    :background-locked="Boolean(acceptTarget) || demoDialogOpen"
  >
    <div class="tasks-page">
      <ExpertDemoScenarioController
        v-if="ExpertDemoScenarioController"
        :enabled="demoEnabled"
        @changed="loadTasks()"
        @reset-dialog-change="demoDialogOpen = $event"
      />
      <PageHeader v-if="demoEnabled"
        eyebrow="PAGE-008 · EXPERT TASKS"
        title="评审任务"
        description="仅展示本人任务。接单前仅见匿名概要、截止时间、费用与评审说明；接受后才能查看匿名论文材料。"
      />
      <QueueToolbar v-else v-model="search" title="评审任务" search-label="搜索评审任务"
        placeholder="匿名编号或题名" :time-scope="timeScope" refresh-label="刷新任务"
        :inert="taskTable?.extensionBusy" :busy="loading || !!taskTable?.extensionBusy" @refresh="loadTasks()">
        <select v-model="follow" aria-label="跟进情况">
          <option value="">全部情况</option>
          <option value="overdue">已逾期</option>
          <option value="PENDING">延期待审</option>
          <option value="REJECTED">延期驳回</option>
          <option value="APPROVED">延期获批</option>
        </select>
        <div ref="columnTools" />
      </QueueToolbar>
      <BlindRail v-if="demoEnabled"
        audience="匿名论文概要与本人任务"
        hidden-from="学生姓名、学号、导师、学校原始论文和其他专家意见"
        :stage="currentGroup.label"
      />

      <p v-if="changedInvitation" ref="invitationNotice" class="tasks-page__notice" role="status" tabindex="-1">
        任务 {{ changedInvitation }} 的邀请状态已变更，已刷新列表，请重新核对
      </p>
      <p v-if="error" class="tasks-page__error" role="alert">{{ error }} <button type="button" @click="loadTasks()">重新加载</button></p>
      <p v-else-if="loading && !tasks.length" class="tasks-page__loading">正在加载任务…</p>
      <ExpertTaskTable v-else ref="taskTable" :preference-identity="demoEnabled ? null : authStore.user" :column-tools="columnTools"
        :rows="visibleTasks" :show-fee="demoEnabled" @accept="acceptTarget = $event"
        @extension-changed="loadTasks">
        <nav class="task-tabs work-tabs" aria-label="任务分组">
          <button
            v-for="tab in tabs"
            :key="tab.value"
            type="button"
            :data-tab="tab.value"
            :disabled="taskTable?.extensionBusy"
            :aria-current="activeTab === tab.value ? 'page' : undefined"
            @click="selectTab(tab.value)"
          >
            <b class="tab-label">{{ tab.label }}</b> <span data-tab-count>{{ tabCounts.get(tab.value) ?? 0 }}</span>
          </button>
        </nav>
        <template v-if="follow && !matchingTasks.length" #empty>
          没有符合条件的任务 <button type="button" class="clear-search" @click="search = follow = ''">清除筛选</button>
        </template>
        <template v-else-if="search.trim() && !matchingTasks.length" #empty>
          没有找到匹配的任务 <button type="button" class="clear-search" @click="search = ''">清空搜索</button>
        </template>
      </ExpertTaskTable>
    </div>

    <template #modal>
      <AcceptTaskDialog v-if="acceptTarget" :key="acceptTarget.id" :task="acceptTarget"
        @cancel="acceptTarget = null" @unavailable="refreshInvitation"
        @accepted="router.push({ path: '/expert/review', query: { task_id: $event } })" />
    </template>
  </PortalLayout>
</template>

<style scoped>
.tasks-page {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  gap: .75rem;
}
.tasks-page > p {
  margin: 0;
  font-size: .875rem;
  line-height: 1.55;
}
.tasks-page__notice,
.tasks-page__error {
  padding: .625rem .875rem;
  border: 1px solid var(--color-status-info-border);
  border-radius: var(--radius-sm);
  background: var(--color-status-info-bg);
  color: var(--color-status-info-fg);
}
.tasks-page__error {
  border-color: var(--color-status-danger-border);
  background: var(--color-status-danger-bg);
  color: var(--color-status-danger-fg);
}
.tasks-page__error button {
  margin-left: .5rem;
  font-weight: 550;
  text-decoration: underline;
  text-underline-offset: .2em;
  cursor: pointer;
}
.tasks-page__loading {
  padding: 2.5rem 1rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text-secondary);
  text-align: center;
}
.tab-label { font-weight: inherit; }
.task-tabs button:disabled { color: var(--color-text-disabled); cursor: default; }
.clear-search {
  padding: .5rem;
  color: var(--color-primary);
  font-weight: 550;
  cursor: pointer;
}
.clear-search:hover { text-decoration: underline; text-underline-offset: .25em; }
/* 六个分组同屏可见，不靠横向滚动寻找待办 */
@media (max-width: 640px) {
  .task-tabs {
    display: grid;
    width: 100%;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0;
  }
}
</style>
