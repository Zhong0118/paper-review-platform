<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { httpApi } from '@/api/request'
import { beijingTime, type ExtensionRecord } from '@/api/taskTiming'

const props = defineProps<{
  taskId?: string
  taskTitle?: string
  canRequest?: boolean
  due?: string
  dueIso?: string
  extensionStatus?: ExtensionRecord['status'] | null
  focusTaskId?: string
}>()
const emit = defineEmits<{ changed: []; pendingCount: [count: number]; clearFocus: [] }>()
const history = ref<ExtensionRecord[]>([])
const loading = ref(false), busy = ref(false), loaded = ref(false)
const error = ref(''), feedback = ref(''), target = ref(''), reason = ref('')
const decisions = ref<Record<string, string>>({})
const past = ref(false)
const listUrl = computed(() => props.taskId
  ? '/expert/tasks/' + props.taskId + '/extensions'
  : '/platform-review/task-extensions')
const mayApply = computed(() => props.taskId && props.canRequest && loaded.value &&
  history.value.every(r => r.status === 'REJECTED'))
const pending = computed(() => history.value.filter(r => r.actionable))
const visible = computed(() => {
  if (props.taskId) return history.value
  if (props.focusTaskId) return history.value.filter(r => r.task_id === props.focusTaskId)
  return past.value ? history.value.filter(r => !r.actionable) : pending.value
})
const labels = { PENDING: '待审批', APPROVED: '已批准', REJECTED: '已驳回' }
function expired(row: ExtensionRecord) {
  return row.can_approve === false || Date.parse(row.requested_due_at) <= Date.now()
}

let generation = 0
async function fetchRecords() {
  const current = ++generation
  loading.value = true
  error.value = ''
  try {
    const records = await httpApi.get<ExtensionRecord[]>(listUrl.value)
    if (current !== generation) return false
    history.value = records
    if (!props.taskId) {
      if (!loaded.value) past.value = pending.value.length === 0 && records.length > 0
      emit('pendingCount', pending.value.length)
    }
    loaded.value = true
  } catch {
    if (current !== generation) return false
    loaded.value = false
    history.value = []
    error.value = '未能加载延期记录，请刷新'
  } finally {
    if (current === generation) loading.value = false
  }
  return true
}
async function load() {
  if (busy.value || !await fetchRecords() || !loaded.value || !props.taskId || !props.canRequest) return
  const current = history.value.find(r => r.status !== 'REJECTED') ?? history.value[0]
  if (current?.status !== (props.extensionStatus ?? undefined) ||
      (current?.status === 'APPROVED' && beijingTime(current.requested_due_at) !== props.due)) emit('changed')
}
defineExpose({ load, busy })

watch(() => props.taskId, () => {
  busy.value = loaded.value = false
  feedback.value = reason.value = target.value = ''
  decisions.value = {}
  history.value = []
  void load()
}, { immediate: true })
watch(() => props.focusTaskId, id => {
  feedback.value = ''
  if (id) past.value = false
})
onBeforeUnmount(() => { generation++ })

function switchGroup(showPast: boolean) {
  past.value = showPast
  if (props.focusTaskId) emit('clearFocus')
}

async function send(row?: ExtensionRecord, status?: 'APPROVED' | 'REJECTED') {
  if (busy.value || loading.value || !loaded.value) return
  const note = (row ? decisions.value[row.id] : reason.value)?.trim()
  if (!note) return
  const requested = Date.parse(target.value + '+08:00')
  if (!row) {
    if (!mayApply.value) return
    if (!Number.isFinite(requested) || requested <= Date.now() || (props.dueIso && requested <= Date.parse(props.dueIso))) {
      error.value = '申请截止须晚于当前时间和评阅截止时间（北京时间）'
      return
    }
  } else if (!row.actionable || (status === 'APPROVED' && expired(row))) {
    error.value = '申请的截止时间已过，请驳回后由专家重新申请'
    return
  }
  const current = generation
  busy.value = true
  feedback.value = error.value = ''
  let failure = ''
  try {
    const key = { idempotencyKey: crypto.randomUUID() }
    if (row) await httpApi.post(listUrl.value + '/' + row.id + ':decide', { status, reason: note }, key)
    else await httpApi.post(listUrl.value, { requested_due_at: new Date(requested).toISOString(), reason: note }, key)
  } catch (err) {
    const msg = (err as { response?: { data?: { message?: string } } }).response?.data?.message
    failure = msg || '操作未完成，请核对当前期限与任务状态'
  }
  if (current !== generation) return
  if (!failure) {
    reason.value = target.value = ''
    if (row) delete decisions.value[row.id]
    feedback.value = row && status ? '任务 ' + row.task_id.slice(0, 8) + ' · ' + labels[status] : '延期申请已提交'
  }
  if (!await fetchRecords()) return
  busy.value = false
  if (failure) error.value = failure
  emit('changed')
}
</script>
<template>
  <section class="extensions" aria-label="评阅延期" data-extension-panel tabindex="-1">
    <header>
      <strong>{{ taskId ? '我的延期记录' : '评阅延期审批' }}</strong>
      <span v-if="!taskId">全部时间</span>
      <button type="button" @click="load" :disabled="loading || busy">刷新记录</button>
    </header>
    <div v-if="!taskId && loaded" class="work-tabs" role="group" aria-label="延期审批分组">
      <button type="button" :aria-pressed="!focusTaskId && !past" @click="switchGroup(false)">全部待审 · {{ pending.length }}</button>
      <button type="button" :aria-pressed="!focusTaskId && past" @click="switchGroup(true)">历史记录 · {{ history.length - pending.length }}</button>
      <span v-if="focusTaskId">当前任务 {{ focusTaskId.slice(0, 8) }}</span>
    </div>
    <p v-if="taskId && taskTitle">{{ taskTitle }} · {{ taskId.slice(0, 8) }}</p>
    <p v-if="taskId && due">{{ canRequest ? '当前评阅截止' : '原任务评阅截止' }} · {{ due }}（北京时间）</p>
    <p v-if="busy && !loading" role="status">{{ taskId ? '正在提交延期申请…' : '正在提交审批结果…' }}</p>
    <p v-else-if="feedback" role="status" class="success">{{ feedback }}</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="loading">正在读取延期记录…</p>
    <template v-else-if="loaded">
      <p v-if="!visible.length">{{ taskId && !canRequest ? '任务已结束，暂无延期记录' :
        focusTaskId ? '当前任务没有可见的延期申请' : taskId || past ? '暂无延期记录' : '暂无待审批申请' }}</p>
      <article v-for="r in visible" :key="r.id" :data-extension-status="r.status">
        <strong>
          <template v-if="!taskId">{{ r.title || '匿名论文' }} · 任务 {{ r.task_id.slice(0, 8) }} · </template>
          {{ r.status === 'PENDING' && !r.actionable ? '任务已结束（未审批）' : labels[r.status] }}
        </strong>
        <p>原截止 {{ beijingTime(r.original_due_at) }} → 申请截止 {{ beijingTime(r.requested_due_at) }}（北京时间）</p>
        <p>{{ beijingTime(r.requested_at) }} 申请：{{ r.reason }}</p>
        <p v-if="r.decided_at">{{ beijingTime(r.decided_at) }} 审批：{{ r.decision_reason }}</p>
        <p v-if="taskId && r.actionable" class="attention">获批前仍按原截止时间计算，可继续评阅和提交</p>
        <template v-if="!taskId && r.actionable">
          <p v-if="expired(r)" class="attention">申请的截止时间已过，请驳回后由专家重新申请</p>
          <label>审批理由<input v-model="decisions[r.id]" :disabled="busy" maxlength="500" required /></label>
          <button v-if="!expired(r)" class="primary" type="button" :disabled="busy || !decisions[r.id]?.trim()" @click="send(r, 'APPROVED')">批准延期</button>
          <button type="button" :disabled="busy || !decisions[r.id]?.trim()" @click="send(r, 'REJECTED')">驳回申请</button>
        </template>
      </article>
      <form v-if="mayApply" @submit.prevent="send()">
        <label>申请截止（北京时间）<input v-model="target" :disabled="busy" type="datetime-local" required /></label>
        <label>延期理由<input v-model="reason" :disabled="busy" maxlength="500" required /></label>
        <button class="primary" :disabled="busy || !target || !reason.trim()">提交延期申请</button>
      </form>
    </template>
  </section>
</template>
<style scoped>
.extensions { display:grid; gap:.65rem; min-width:0; padding:1rem; border:1px solid #ccd7e1; border-radius:.35rem; background:white; color:#243846; font-size:.875rem; overflow-wrap:anywhere; }
header,form,article { display:flex; flex-wrap:wrap; align-items:end; gap:.65rem; min-width:0; }
header { align-items:center; }
header button { margin-left:auto; }
header span,.work-tabs span { color:var(--color-text-secondary); font-size:.8rem; }
article { border-top:1px solid #dde3eb; padding-top:.65rem; }
article > p,article > strong { width:100%; }
p { margin:0; }
.success { color:#19654e; }
.attention,[role=alert] { color:#90500e; }
label { display:grid; gap:.25rem; flex:1 1 13rem; min-width:0; }
input, button { box-sizing:border-box; min-width:0; max-width:100%; border:1px solid #becddd; border-radius:.35rem; padding:.45rem .65rem; font:inherit; }
input { width:100%; }
button { background:white; color:var(--color-primary); cursor:pointer; }
button.primary { background:var(--color-primary); border-color:var(--color-primary); color:white; }
button:disabled { opacity:.55; cursor:default; }
@media(max-width:640px) {
  .extensions { padding:.75rem; }
  label { flex-basis:100%; }
  form button,article > button { flex:auto; }
}
</style>
