<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import BlindRail from '@/components/app/BlindRail.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import { useScenarioService } from '@/demo/serviceProvider'
import { reviewPeriod } from '@/api/taskTiming'
import AcceptTaskDialog from '../components/AcceptTaskDialog.vue'
import { isAccessDenied, isConflict } from '@/api/errors'
import { getInvitation, listExpertTasks, rejectTask } from '@/api/expertTasks'
import { toExpertTask, type ExpertTaskItem } from '../task'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'

const router = useRouter()
const route = useRoute()
const auth = useAuthStore()
const demoEnabled = import.meta.env.VITE_DEMO_MODE === 'true'
const service = demoEnabled ? useScenarioService() : null

const task = ref<ExpertTaskItem | null>(null)
const loading = ref(true)
const error = ref('')

const rejectReasons = ['', '方向不符', '时间不足', '利益冲突', '其他']
const rejectReason = ref('')
const rejectOtherDetail = ref('')
const rejectOpen = ref(false)
const rejectPending = ref(false)
const rejectError = ref('')
const rejectDialog = ref<HTMLElement | null>(null)
const rejectDialogOpener = ref<HTMLElement | null>(null)

// 接受二次确认
const acceptOpen = ref(false)
const isOtherReason = computed(() => rejectReason.value === '其他')
// 提交原因：选择「其他」时必须以「其他：说明」提交（设计规格 §5.6 下拉+说明）。
const submittedReason = computed(() =>
  rejectReason.value === '其他' ? `其他：${rejectOtherDetail.value.trim()}` : rejectReason.value,
)

const canConfirmReject = computed(
  () =>
    !rejectPending.value &&
    rejectReason.value !== '' &&
    (rejectReason.value !== '其他' || rejectOtherDetail.value.trim() !== ''),
)

let generation = 0
async function loadInvitation() {
  const request = ++generation
  task.value = null
  error.value = ''
  loading.value = true
  acceptOpen.value = rejectOpen.value = false
  rejectPending.value = false
  rejectError.value = ''
  try {
    if (demoEnabled && service) {
      const tasks = await service.listExpertTasks({ own: true })
      if (request === generation) task.value = tasks.find(t => t.status === 'INVITED') ?? tasks[0] ?? null
      return
    }
    const id = route.query.task_id
    const pending = (await listExpertTasks()).filter(t => t.status === 'INVITED')
    if (request !== generation) return
    if (id === undefined && !pending.length) return
    const selected = id === undefined && pending.length === 1 ? pending[0] : pending.find(t => t.id === id)
    if (!selected) throw new Error('请从任务列表选择有效的待接邀请')
    const invitation = await getInvitation(selected.id)
    if (request !== generation) return
    if (invitation.id !== selected.id || invitation.status !== 'INVITED') {
      throw new Error('邀请状态已变更，请返回任务列表')
    }
    task.value = toExpertTask(invitation)
  } catch (err) {
    if (request === generation) error.value = err instanceof Error ? err.message : '邀请信息加载失败'
  } finally {
    if (request === generation) loading.value = false
  }
}

watch([() => route.query.task_id, () => auth.user?.id], loadInvitation, { immediate: true })
onBeforeUnmount(() => generation++)

function unavailable() {
  acceptOpen.value = rejectOpen.value = false
  rejectPending.value = false
  task.value = null
  error.value = '邀请状态已变更，请从任务列表重新核对'
}

async function openRejectDialog() {
  rejectReason.value = ''
  rejectOtherDetail.value = ''
  rejectError.value = ''
  rejectOpen.value = true
  if (document.activeElement instanceof HTMLElement) {
    rejectDialogOpener.value = document.activeElement
  }
  await nextTick()
  rejectDialog.value?.querySelector<HTMLElement>('[data-reject-reason]')?.focus()
}

async function cancelReject() {
  if (rejectPending.value) return
  rejectOpen.value = false
  rejectError.value = ''
  await nextTick()
  rejectDialogOpener.value?.focus()
  rejectDialogOpener.value = null
}

function handleRejectKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    void cancelReject()
    return
  }
  if (event.key !== 'Tab') return
  const focusable = Array.from(
    rejectDialog.value?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), select, textarea, input',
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

async function confirmReject() {
  if (!task.value || rejectPending.value || !canConfirmReject.value) return
  const request = generation
  rejectPending.value = true
  rejectError.value = ''
  try {
    if (!demoEnabled) await rejectTask(task.value.id, submittedReason.value)
    else if (service) await service.rejectExpertTask(task.value.id, submittedReason.value)
    if (request !== generation) return
    rejectOpen.value = false
    task.value = null
    if (!demoEnabled) await router.replace('/expert/tasks')
  } catch (err) {
    if (request !== generation) return
    if (!demoEnabled && (isConflict(err) || isAccessDenied(err))) return unavailable()
    rejectError.value = err instanceof Error ? err.message : '拒绝任务失败，请稍后重试。'
    rejectPending.value = false
  }
}
</script>

<template>
  <PortalLayout
    :menu-items="portalMenus('expert', demoEnabled)"
    active-path="/expert/tasks"
    context-label="专家端 · 双盲评阅"
    :background-locked="acceptOpen || rejectOpen"
    :user-name="auth.user?.displayName ?? '周明远教授'"
  >
    <div class="invite-page">
      <PageHeader v-if="demoEnabled"
        eyebrow="PAGE-009 · REVIEW INVITATION"
        title="评审邀请"
        description="确认专业匹配、截止时间、评阅费和回避声明后决定是否接单；拒绝需选择原因并等待平台改派。"
      />
      <header v-else class="work-tools">
        <h1>评审邀请</h1>
        <RouterLink v-if="task" class="work-link" to="/expert/tasks">返回任务列表</RouterLink>
      </header>
      <BlindRail v-if="demoEnabled"
        audience="匿名概要、任务规则与本人回避声明"
        hidden-from="接单前不开放论文正文；始终不展示学生与导师身份"
        stage="接审确认"
      />

      <p v-if="error" class="invite-page__error" role="alert">{{ error }} · <RouterLink to="/expert/tasks">返回任务列表</RouterLink></p>
      <p v-else-if="loading" class="invite-page__loading">正在加载邀请信息…</p>
      <p v-else-if="!task" class="invite-page__empty">
        当前没有待处理的评审邀请。可前往
        <RouterLink to="/expert/tasks">评审任务</RouterLink> 查看历史任务。
      </p>

      <section v-else class="invite-sheet">
        <div class="invite-sheet__head">
          <h2>匿名任务 <code>{{ task.anonymousId }}</code></h2>
          <mark data-status="INVITED">待接受</mark>
        </div>
        <dl>
          <div class="invite-sheet__title">
            <dt>匿名题目</dt>
            <dd>{{ task.anonymousTitle }}</dd>
          </div>
          <div v-if="demoEnabled">
            <dt>匿名摘要</dt>
            <dd>{{ task.abstract }}</dd>
          </div>
          <div>
            <dt>送审方向</dt>
            <dd>{{ task.discipline.name }}</dd>
          </div>
          <div v-if="demoEnabled">
            <dt>匹配说明</dt>
            <dd>{{ task.matchNote }}</dd>
          </div>
          <div>
            <dt>接单截止{{ demoEnabled ? '' : '（北京时间）' }}</dt>
            <dd>
              <time v-if="task.acceptBy">{{ task.acceptBy }}</time><template v-else>未设置接单期限</template>
              <span v-if="!demoEnabled && task.overdue" class="overdue">已逾期，仍可接单</span>
            </dd>
          </div>
          <div v-if="demoEnabled">
            <dt>评阅截止</dt>
            <dd><time>{{ task.dueAt }}</time></dd>
          </div>
          <div v-else>
            <dt>评阅期限</dt>
            <dd>{{ reviewPeriod(task.reviewDays) }}</dd>
          </div>
          <div v-if="demoEnabled && task.fee != null">
            <dt>评审费用</dt>
            <dd>
              <strong>¥ {{ task.fee.toFixed(2) }}</strong>
              <span class="invite-sheet__fee-note">{{ task.feeNote }}</span>
            </dd>
          </div>
          <div v-if="demoEnabled">
            <dt>评审模板</dt>
            <dd>{{ task.templateNote }}</dd>
          </div>
        </dl>

        <p class="invite-sheet__disclosure">接受即确认不存在应回避的合作、亲属或利益关系，并遵守双盲评阅约定。</p>

        <p v-if="demoEnabled" class="invite-sheet__hint">
          接受任务前不开放论文正文，接受后可进入在线评阅工作台查看匿名论文材料。
        </p>
        <p v-else class="invite-sheet__hint">接单后可阅读匿名稿，学生和导师身份始终隐藏。</p>

        <footer>
          <button
            class="invite-sheet__quiet"
            type="button"
            data-action="open-reject-dialog"
            @click="openRejectDialog"
          >
            拒绝任务
          </button>
          <button
            class="invite-sheet__primary"
            type="button"
            data-action="accept-task"
            @click="acceptOpen = true"
          >
            接受任务并开始评阅
          </button>
        </footer>
      </section>
    </div>

    <template #modal>
      <AcceptTaskDialog v-if="acceptOpen && task" :key="task.id" :task="task"
        @cancel="acceptOpen = false" @unavailable="unavailable"
        @accepted="router.push(demoEnabled ? '/expert/review' : { path: '/expert/review', query: { task_id: $event } })" />

      <div v-if="rejectOpen" class="dialog-backdrop">
        <section
          ref="rejectDialog"
          class="action-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reject-dialog-title"
          @keydown="handleRejectKeydown"
        >
          <h2 id="reject-dialog-title">拒绝该评审邀请？</h2>
          <div v-if="task" class="dialog-subject">
            <span>匿名任务 <code>{{ task.anonymousId }}</code></span>
            <strong>{{ task.anonymousTitle }}</strong>
          </div>
          <p>拒绝后该任务将退回平台重新派单。为避免影响评审进度，请选择拒绝原因。</p>
          <label>
            <span>拒绝原因（必选）</span>
            <select v-model="rejectReason" data-reject-reason>
              <option v-for="reason in rejectReasons" :key="reason" :value="reason">
                {{ reason === '' ? '请选择原因' : reason }}
              </option>
            </select>
          </label>
          <label v-if="isOtherReason" class="reject-detail">
            <span>拒绝说明（必填）</span>
            <textarea
              v-model="rejectOtherDetail"
              data-reject-reason-detail
              rows="3"
              placeholder="请说明具体拒绝原因"
            />
          </label>
          <p v-if="rejectError" class="action-dialog__error" role="alert">{{ rejectError }}</p>
          <footer>
            <button
              type="button"
              data-action="cancel-reject"
              :disabled="rejectPending"
              @click="cancelReject"
            >
              取消
            </button>
            <button
              type="button"
              data-action="confirm-reject-task"
              :disabled="!canConfirmReject"
              @click="confirmReject"
            >
              {{ rejectPending ? '正在拒绝…' : '确认拒绝' }}
            </button>
          </footer>
        </section>
      </div>
    </template>
  </PortalLayout>
</template>

<style scoped>
.invite-page {
  display: grid;
  width: 100%;
  min-width: 0;
  max-width: 56rem;
  margin-inline: auto;
  gap: .875rem;
}
.invite-page__error,
.invite-page__loading,
.invite-page__empty {
  margin: 0;
  padding: .75rem 1rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text-secondary);
  font-size: .875rem;
  line-height: 1.6;
}
.invite-page__error {
  border-color: var(--color-status-danger-border);
  background: var(--color-status-danger-bg);
  color: var(--color-status-danger-fg);
}
:is(.invite-page__error, .invite-page__empty) a {
  color: var(--color-primary);
  font-weight: 550;
  text-decoration: underline;
  text-underline-offset: .2em;
}

.invite-sheet {
  min-width: 0;
  padding: 1.25rem 1.5rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text-body);
  font-size: .875rem;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.invite-sheet__head {
  display: flex;
  gap: .75rem;
  align-items: center;
  justify-content: space-between;
}
.invite-sheet__head h2 {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: .875rem;
  font-weight: 400;
}
.invite-sheet__head code {
  margin-left: .25rem;
  color: var(--color-text-strong);
  font-family: var(--font-data);
  font-weight: 600;
}
.invite-sheet__head mark {
  flex-shrink: 0;
  padding: .0625rem .5rem;
  border: 1px solid var(--color-status-warning-border);
  border-radius: var(--radius-xs);
  background: var(--color-status-warning-bg);
  color: var(--color-status-warning-fg);
  font-size: .75rem;
  font-weight: 550;
  line-height: 1.25rem;
}

.invite-sheet dl { margin: .5rem 0 0; }
.invite-sheet dl div {
  display: grid;
  grid-template-columns: 10.5rem minmax(0, 1fr);
  gap: .75rem;
  padding: .625rem 0;
  border-bottom: 1px solid var(--color-border-subtle);
}
.invite-sheet dt { color: var(--color-text-secondary); }
.invite-sheet dd { margin: 0; color: var(--color-text-primary); font-variant-numeric: tabular-nums; }
/* 题名是首要识别信息，单独占一行 */
.invite-sheet dl .invite-sheet__title { display: block; padding-top: 0; }
.invite-sheet__title dt { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.invite-sheet__title dd {
  color: var(--color-text-strong);
  font-family: var(--font-display);
  font-size: 1.25rem;
  font-weight: 600;
  line-height: 1.5;
}
.invite-sheet dd strong { font-weight: 600; }
.invite-sheet__fee-note { margin-left: .5rem; color: var(--color-text-secondary); font-size: .8125rem; }
.overdue { display: inline-block; margin-inline-start: .5rem; color: var(--color-warning); font-weight: 550; }

.invite-sheet__disclosure { margin: 1rem 0 0; }
.invite-sheet__hint {
  margin: .75rem 0 0;
  padding: .5rem .75rem;
  border-left: 3px solid var(--color-blind-rail);
  background: var(--color-blind-rail-soft);
  color: var(--color-text-body);
}
.invite-sheet footer {
  display: flex;
  gap: .5rem;
  justify-content: flex-end;
  margin-top: 1.25rem;
}
.invite-sheet footer button {
  min-height: var(--control-height);
  padding: 0 .875rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text-body);
  font-weight: 550;
  cursor: pointer;
  transition: border-color var(--duration-fast), background-color var(--duration-fast);
}
.invite-sheet footer .invite-sheet__quiet:hover { border-color: var(--color-border-hover); }
.invite-sheet footer .invite-sheet__primary {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--color-text-inverse);
}
.invite-sheet footer .invite-sheet__primary:hover {
  border-color: var(--color-primary-hover);
  background: var(--color-primary-hover);
}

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

.dialog-subject {
  display: grid;
  gap: .25rem;
  padding: .75rem .875rem;
  border-radius: var(--radius-sm);
  background: var(--color-fill);
  color: var(--color-text-body);
  font-size: .875rem;
  line-height: 1.55;
  font-variant-numeric: tabular-nums;
}
.dialog-subject strong { color: var(--color-text-strong); font-weight: 600; }
.dialog-subject code { font-family: var(--font-data); font-size: .8125rem; }

.action-dialog label {
  display: grid;
  gap: .375rem;
  color: var(--color-text-primary);
  font-size: .875rem;
  font-weight: 550;
}
.action-dialog :is(select, textarea) {
  width: 100%;
  min-height: var(--control-height);
  padding: .5rem .625rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text-primary);
  font-size: .875rem;
  font-weight: 400;
  line-height: 1.6;
}
.action-dialog :is(select, textarea):hover { border-color: var(--color-border-hover); }
.action-dialog :is(select, textarea):focus-visible { border-color: var(--color-focus); outline-offset: 0; }
.action-dialog textarea { resize: vertical; }
.action-dialog textarea::placeholder { color: var(--color-text-tertiary); opacity: 1; }
.action-dialog button[data-action='confirm-reject-task'] {
  border-color: var(--color-danger);
  background: var(--color-danger);
  color: var(--color-text-inverse);
}
.action-dialog button[data-action='confirm-reject-task']:enabled:hover {
  border-color: var(--color-danger-hover);
  background: var(--color-danger-hover);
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
  .action-dialog :is(select, textarea) { font-size: 1rem; }
  .invite-sheet { padding: 1rem; }
  .invite-sheet dl div { grid-template-columns: minmax(0, 1fr); gap: .125rem; }
  .invite-sheet footer { flex-direction: column-reverse; }
  .invite-sheet footer button { min-height: var(--control-height-touch); }
}
</style>
