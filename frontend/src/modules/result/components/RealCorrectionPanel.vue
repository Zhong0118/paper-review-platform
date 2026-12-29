<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { correctionCommand, getTaskCorrections, listCorrections, type Correction, type CorrectionAction, type TaskCorrections } from '@/api/corrections'
import type { CheckAck } from '@/api/reviewChecks'
import type { SchoolResults } from '@/api/results'
import { apiErrorCode, isAccessDenied, isConflict } from '@/api/errors'
import type { ReviewRuleDimension, ReviewScoreDraft, ReviewScoreInput } from '@/modules/review/scoring'
import { useAuthStore } from '@/stores/auth'
import ReviewFormPane from '@/modules/review/components/ReviewFormPane.vue'
import ReviewCheckSummary from '@/components/app/ReviewCheckSummary.vue'

const props = defineProps<{
  mode: 'expert' | 'platform' | 'school'
  taskId?: string
  thesisId?: string
  initialCorrectionId?: string
  focusPending?: boolean
  unpublished?: boolean
  dimensions?: ReviewRuleDimension[]
  paperTitle?: string
  schoolResult?: Pick<SchoolResults, 'thesis_id' | 'publication_no' | 'base_result_id' | 'effective_revision_id'>
}>()
const emit = defineEmits<{ changed: []; conflict: []; currentResult: [payload: ReviewScoreInput] }>()
type PanelRow = Omit<Correction, 'status'> & { status: Correction['status'] | 'ROUND_CLOSED' }
const openStatuses = ['REQUESTED', 'APPROVED', 'AWAITING_SCHOOL']
function displayRows(records: Correction[], roundClosed = false): PanelRow[] {
  // Preserve the recorded decision, but never offer actions on a terminated round.
  return records.map(row => (roundClosed || row.round_closed) && openStatuses.includes(row.status)
    ? { ...row, status: 'ROUND_CLOSED' } : row)
}
const rows = ref<PanelRow[]>([])
const context = ref<TaskCorrections | null>(null)
const baselineConfirmed = ref<boolean>()
const reason = ref('')
const loading = ref(true)
const pending = ref(false)
const revisionForm = ref<InstanceType<typeof ReviewFormPane>>()
const error = ref('')
const notice = ref('')
const selectedId = ref('')
const confirmation = ref<{ action: CorrectionAction; target: string; body: unknown; decision?: string } | null>(null)
const auth = useAuthStore()
const ready = ref(false)
let generation = 0
let readId = 0
let retryCommand: { signature: string; key: string } | null = null
const query = ref(''), pendingOnly = ref(false)
const pendingCount = computed(() => rows.value.filter(r => r.status === 'REQUESTED').length)
const queue = computed(() => [...rows.value].sort((a,b) => Number(b.status === 'REQUESTED') - Number(a.status === 'REQUESTED')))
function matches(row: PanelRow, text: string, onlyPending: boolean) {
  const needle = text.trim().toLowerCase()
  return (!onlyPending || row.status === 'REQUESTED') && [row.task_id,row.id].some(id => id.toLowerCase().includes(needle))
}
const visibleRows = computed(() => {
  if (props.mode === 'platform') return queue.value.filter(row => matches(row,query.value,pendingOnly.value))
  if (props.mode === 'school' && props.thesisId) return rows.value.filter(row =>
    row.thesis_id === props.thesisId && (!props.initialCorrectionId || row.id === props.initialCorrectionId))
  return rows.value
})
const selected = computed(() => visibleRows.value.find(row => row.id === selectedId.value))
const canRequest = computed(() => props.mode === 'expert' && !!context.value?.base_result_id && !context.value.round_closed &&
  !rows.value.some(row => openStatuses.includes(row.status)))
const labels = computed<Record<PanelRow['status'], string>>(() => ({
  REQUESTED: '待平台审批', APPROVED: '已批准，待专家提交', REJECTED: '平台已驳回', CANCELLED: '申请已取消',
  AWAITING_SCHOOL: props.mode === 'school' ? '待确认更正' : '待学校确认',
  ACTIVATED: '更正已生效', SCHOOL_REJECTED: '学校未予确认',
  ROUND_CLOSED: '送审已结束',
}))
const noteLabels: Record<string,string> = {EXPERT_REQUEST:'申请理由', PLATFORM_DECISION:'平台意见', SCHOOL_DECISION:'学校意见'}
const fieldLabels: Record<string, string> = { topicValue: '选题价值', literatureTheory: '文献与理论基础', methodology: '研究方法', innovation: '创新性', writingStandards: '写作与学术规范', resultsWorkload: '研究成果与工作量', recommendation: '评审建议', overallComment: '总体评价', issues: '主要问题', strengths: '主要优点', revisionAdvice: '修改建议', evaluations: '分项评价' }
function fieldValue(value: unknown): string {
  return value && typeof value === 'object' ? Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, text]) => `${fieldLabels[key] ?? key}：${text}`).join('；') : String(value ?? '')
}
const comparison = computed(() => {
  const { before, revision } = selected.value ?? {}
  if (props.mode !== 'school' || !before || !revision) return []
  return Object.entries(fieldLabels).map(([key, label]) => {
    const field = key as keyof ReviewScoreInput
    const previous = fieldValue(before.payload[field])
    const next = fieldValue(revision.payload[field])
    return { key, label, previous, next, changed: previous !== next }
  }).filter(row => row.previous || row.next)
})
const changedFields = computed(() => comparison.value.filter(row => row.changed))
const unchangedFields = computed(() => comparison.value.filter(row => !row.changed))
// A request version counts edits to the request. Only the matching result identifies a publication.
const matchesCurrent = computed(() => {
  const result = props.schoolResult, row = selected.value
  return !!result && !!row && result.thesis_id === row.thesis_id &&
    result.base_result_id === row.base_result_id && result.effective_revision_id === row.base_revision_id
})
const beforeLabel = computed(() => {
  if (props.unpublished) return '原评阅结果'
  const number = props.schoolResult?.publication_no
  if (number && matchesCurrent.value && selected.value?.status === 'AWAITING_SCHOOL') return `第 ${number} 版`
  return props.schoolResult ? '更正前' : '原生效版本'
})
const canCompare = computed(() => !!selected.value?.before && !!selected.value.revision &&
  (!props.schoolResult || matchesCurrent.value))
watch(canCompare, valid => {
  if (props.mode === 'school' && !valid) confirmation.value = null
})
const seed = ref<ReviewScoreDraft>()
const local = ref<ReviewScoreDraft>()
const dirty = computed(() => !!local.value || !!reason.value.trim())
function canLeave() {
  return !pending.value && (!dirty.value || window.confirm('更正内容尚未保存，确定放弃本次编辑吗？'))
}
const editing = computed(() => props.mode === 'expert' && selected.value?.status === 'APPROVED')
const heading = ref<HTMLElement>()
function focusCorrection() {
  const pendingRow = visibleRows.value.find(row => row.status === 'AWAITING_SCHOOL')
  if (pendingRow) choose(pendingRow.id)
  heading.value?.focus({ preventScroll: true })
  heading.value?.scrollIntoView?.({ block: 'start' })
}
defineExpose({ dirty, pending, canLeave, editing, focusCorrection })
function refresh() {
  if (!canLeave()) return
  reason.value = notice.value = ''
  void load()
}

function choose(id: string) {
  if (selectedId.value === id || !canLeave()) return
  reason.value = notice.value = ''
  selectedId.value = id
}
function filter(text: string, onlyPending: boolean) {
  if (selected.value && !matches(selected.value,text,onlyPending)) {
    if (!canLeave()) return
    reason.value = notice.value = ''
    selectedId.value = ''
  }
  query.value = text
  pendingOnly.value = onlyPending
  if (!selected.value) selectedId.value = visibleRows.value[0]?.id ?? ''
}
function search(event: Event) {
  const input = event.target as HTMLInputElement
  filter(input.value, pendingOnly.value)
  if (input.value !== query.value) input.value = query.value
}
function selectRecord(event: Event) {
  const select = event.target as HTMLSelectElement
  if (!canLeave()) {
    select.value = selectedId.value
    return
  }
  reason.value = ''
  selectedId.value = select.value
}
const baseVersion = ref<number>()
const compare = ref(false)
const needsRefresh = ref(false)
const requestDisabled = computed(() => pending.value || loading.value || needsRefresh.value ||
  baselineConfirmed.value === false || !reason.value.trim())
const remote = computed(() => selected.value?.draft_payload && Object.keys(selected.value.draft_payload).length
  ? selected.value.draft_payload as ReviewScoreDraft : context.value?.current_payload)
const differences = computed(() => Object.keys(fieldLabels).filter(field => {
  const key = field as keyof ReviewScoreInput
  return fieldValue(remote.value?.[key]) !== fieldValue(local.value?.[key])
}))

function resetEditing() {
  seed.value = undefined; local.value = undefined; baseVersion.value = undefined
  compare.value = false
}
function takeRemote() {
  seed.value = remote.value; local.value = undefined; baseVersion.value = selected.value?.version
  compare.value = false
}
function keepLocal() {
  if (!compare.value || needsRefresh.value || selected.value?.status !== 'APPROVED') return
  baseVersion.value = selected.value.version; compare.value = false
}
function clearRecords() {
  query.value = ''; pendingOnly.value = false
  baselineConfirmed.value = undefined; needsRefresh.value = false
  rows.value = []; context.value = null; ready.value = false; reason.value = ''; confirmation.value = null
  selectedId.value = ''; notice.value = ''; retryCommand = null; resetEditing()
}
watch(selectedId, () => { confirmation.value = null; retryCommand = null; resetEditing(); takeRemote() }, { flush: 'sync' })

async function load() {
  const own = ++readId
  const focusOnArrival = props.focusPending && !ready.value
  loading.value = true; error.value = ''
  try {
    if (props.mode === 'expert' && props.taskId) {
      const data = await getTaskCorrections(props.taskId)
      if (own !== readId) return
      // The effective scores and identifiers must come from the same read.
      const previous = context.value
      if (data.base_result_id) {
        if (!data.current_payload) throw new Error('未能读取生效评阅意见，请刷新记录')
        if (previous && (previous.base_result_id !== data.base_result_id || previous.base_revision_id !== data.base_revision_id)) {
          baselineConfirmed.value = false
        }
        emit('currentResult', data.current_payload)
      }
      context.value = data
      rows.value = displayRows(data.requests, data.round_closed)
    } else if (props.mode !== 'expert') {
      const data = props.mode === 'school' && props.thesisId
        ? await listCorrections('school', props.thesisId) : await listCorrections(props.mode)
      if (own !== readId) return
      rows.value = displayRows(data)
    }
    if (!visibleRows.value.some(row => row.id === selectedId.value)) {
      if (props.mode === 'platform') reason.value = ''
      const priority = props.mode === 'expert' ? 'APPROVED' : props.mode === 'school' ? 'AWAITING_SCHOOL' : 'REQUESTED'
      selectedId.value = visibleRows.value.find(row => row.status === priority)?.id ?? visibleRows.value[0]?.id ?? ''
    }
    if ((props.mode === 'platform' && selected.value?.status !== 'REQUESTED') ||
      (props.mode === 'school' && selected.value?.status !== 'AWAITING_SCHOOL') || context.value?.round_closed) reason.value = ''
    if (selected.value?.status !== 'APPROVED' || props.mode !== 'expert') resetEditing()
    else if (!local.value) takeRemote()
    else if (selected.value.version !== baseVersion.value || needsRefresh.value) compare.value = true
    needsRefresh.value = false; ready.value = true
  } catch (err) {
    if (own !== readId) return
    if (isAccessDenied(err)) clearRecords()
    error.value = err instanceof Error ? err.message : '更正记录加载失败'
  } finally {
    if (own === readId) loading.value = false
  }
  if (focusOnArrival && selected.value?.status === 'AWAITING_SCHOOL') {
    await nextTick()
    if (own === readId) focusCorrection()
  }
}
watch(() => [props.mode, props.taskId, props.thesisId, props.initialCorrectionId,
  auth.user?.id, auth.user?.role, auth.user?.tenantId, auth.sessionVersion], () => {
  generation++; pending.value = false; clearRecords(); void load()
}, { immediate: true, flush: 'sync' })
function warnOnUnload(event: BeforeUnloadEvent) {
  if (props.mode !== 'expert' && (dirty.value || pending.value)) {
    event.preventDefault()
    event.returnValue = true
  }
}
if (props.mode !== 'expert') window.addEventListener('beforeunload', warnOnUnload)
onBeforeUnmount(() => {
  generation++
  readId++
  window.removeEventListener('beforeunload', warnOnUnload)
})

async function act(action: CorrectionAction, target: string, body: unknown) {
  if (pending.value || loading.value || needsRefresh.value || !ready.value) return
  if (action === 'cancel' && (confirmation.value || compare.value || selected.value?.id !== target ||
    (dirty.value && !window.confirm('取消申请将结束本次更正，未保存的内容会丢失。确定取消申请吗？')))) return
  if (action === 'decide' && (selected.value?.id !== target || selected.value.status !== 'REQUESTED')) return
  if ((action === 'activate' || action === 'reject') &&
    (selected.value?.id !== target || selected.value.status !== 'AWAITING_SCHOOL' || !canCompare.value)) return
  if (['draft','submit'].includes(action) && (compare.value || selected.value?.id !== target || selected.value.status !== 'APPROVED')) return
  const own = generation
  const signature = JSON.stringify({ action, target, body })
  if (!retryCommand || retryCommand.signature !== signature) retryCommand = { signature, key: crypto.randomUUID() }
  pending.value = true; error.value = ''; notice.value = ''
  try {
    const result = await correctionCommand(action, target, body, retryCommand.key)
    if (own !== generation) return
    retryCommand = null; confirmation.value = null; reason.value = ''
    rows.value = [result, ...rows.value.filter(row => row.id !== result.id)]
    if (action === 'request') {
      baselineConfirmed.value = undefined
      selectedId.value = result.id
    }
    if (action === 'draft') takeRemote()
    else resetEditing()
    if (action === 'decide') {
      const outcome = result.status === 'APPROVED' ? '已批准，待专家提交更正' : '已驳回，原结果保持有效'
      notice.value = `任务 ${result.task_id.slice(0,8)} · ${outcome}`
    } else if (action === 'request') notice.value = '更正申请已提交，待平台审批'
    else notice.value = action === 'draft' ? '更正草稿已保存' : '操作已完成，记录已刷新'
    await load()
    if (own === generation) emit('changed')
  } catch (err) {
    if (own !== generation) return
    confirmation.value = null
    if (action === 'submit' && apiErrorCode(err) === 'CHECK_ACK_REQUIRED') {
      retryCommand = null
      pending.value = false
      await nextTick()
      if (own === generation) revisionForm.value?.requireRecheck()
      return
    }
    if (isAccessDenied(err)) clearRecords()
    if (isConflict(err)) {
      if (props.mode === 'school') {
        // The queue, publication and decision must be re-read together by the page.
        clearRecords()
        emit('conflict')
        return
      }
      retryCommand = null; needsRefresh.value = true; await load()
      if (own !== generation || error.value) return
      error.value = '记录已变化，请核对刷新后的内容再操作。'
    } else {
      error.value = err instanceof Error ? err.message : '操作失败，可重试'
      if (local.value) error.value += '。本地更正内容已保留。'
    }
  } finally { if (own === generation) pending.value = false }
}
function requestCorrection() {
  if (!canRequest.value || !context.value || !props.taskId || requestDisabled.value) return
  void act('request', props.taskId, { base_result_id: context.value.base_result_id,
    base_revision_id: context.value.base_revision_id, reason: reason.value.trim() })
}
const reasonInput = ref<HTMLTextAreaElement>()
const returnButton = ref<HTMLButtonElement>()
watch(confirmation, current => {
  if (current) returnButton.value?.focus()
}, { flush:'post' })
async function cancelConfirmation() {
  if (pending.value) return
  confirmation.value = null
  await nextTick()
  reasonInput.value?.focus()
}
function decide(action: 'decide' | 'activate' | 'reject', decision?: string) {
  if (!selected.value || !reason.value.trim()) return
  if (props.mode === 'school' && !canCompare.value) return
  confirmation.value = { action, decision, target: selected.value.id, body: { version: selected.value.version,
    reason: reason.value.trim(), ...(decision ? { decision } : {}) } }
}
function draftAction(payload: ReviewScoreDraft, submit: boolean, ack?: CheckAck) {
  if (selected.value?.status !== 'APPROVED' || compare.value || needsRefresh.value || pending.value || loading.value) return
  local.value = payload
  const body = { version: selected.value.version, payload, ...(submit && ack ? { check_ack: ack } : {}) }
  if (submit) confirmation.value = { action: 'submit', target: selected.value.id, body }
  else void act('draft', selected.value.id, body)
}
</script>

<template>
  <section class="correction-panel" :class="{approvals:mode==='platform'}" aria-label="正式结果更正">
    <header v-if="mode==='platform'" class="work-tools">
      <h1>评阅更正审批</h1>
      <input type="search" :value="query" placeholder="搜索任务号或申请号" aria-label="搜索任务号或申请号"
        :disabled="pending || loading || !!confirmation" @input="search" />
      <button :disabled="pending || loading || !!confirmation" @click="refresh">刷新</button>
    </header>
    <template v-else>
      <h2 ref="heading" tabindex="-1">正式结果更正</h2>
      <p v-if="mode === 'school' && paperTitle && selected" class="paper-name">{{ paperTitle }} <small>{{ thesisId?.slice(0, 8) }}</small></p>
      <p v-if="mode === 'expert' && context?.round_closed">本轮送审已结束，仅可查看记录。</p>
      <p v-else-if="mode === 'expert'">学校确认前，已发布的旧结果继续有效。更正保留原记录，不恢复论文阅读权限。</p>
      <p v-else-if="mode === 'school' && selected?.status === 'AWAITING_SCHOOL'" class="effect">
        {{ unpublished ? '确认更正后仍需发布。' : '确认后，学生和关联导师将看到更新的结果。' }}
      </p>
    </template>
    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="loading" role="status">正在加载更正记录…</p>
    <p v-if="error" role="alert">{{ error }} <button v-if="mode!=='platform'" type="button" :disabled="pending || loading" @click="load">刷新记录</button></p>
    <template v-if="ready">
      <nav v-if="mode==='platform'" class="work-tabs" aria-label="更正进度">
        <button :aria-pressed="!pendingOnly" :disabled="pending || loading || !!confirmation" @click="filter(query,false)">全部申请<b>{{rows.length}}</b></button>
        <button :aria-pressed="pendingOnly" :disabled="pending || loading || !!confirmation" @click="filter(query,true)">待审批<b>{{pendingCount}}</b></button>
      </nav>
      <p v-if="!visibleRows.length" class="work-empty">{{query ? '未找到匹配的更正申请' : pendingOnly ? '当前没有待审批的申请' : '暂无更正申请。'}}</p>
      <div v-if="mode==='platform' && visibleRows.length" class="request-list">
        <div class="work-columns"><span>任务号</span><span>申请理由</span><span>申请时间</span><span>状态</span><span>操作</span></div>
        <button v-for="row in visibleRows" :key="row.id" :data-request-id="row.id" class="work-row"
          :aria-pressed="selectedId===row.id" :disabled="pending || loading || !!confirmation" @click="choose(row.id)">
          <strong>{{row.task_id.slice(0,8)}}</strong>
          <span class="excerpt">{{row.notes.find(n=>n.kind==='EXPERT_REQUEST')?.reason || '无申请说明'}}</span>
          <time :datetime="row.created_at">{{row.created_at ? new Date(row.created_at).toLocaleString('zh-CN',{hour12:false}) : '—'}}</time>
          <span class="work-badge" :class="{active:row.status==='REQUESTED'}">{{labels[row.status]}}</span>
          <span class="view">{{selectedId===row.id ? '当前申请' : row.status==='REQUESTED' ? '去审批' : '查看'}}</span>
        </button>
      </div>
      <label v-if="visibleRows.length && mode !== 'platform' && (mode === 'expert' || visibleRows.length > 1 || initialCorrectionId)">更正记录
        <select :value="selectedId" :disabled="pending || !!confirmation || !!initialCorrectionId" @change="selectRecord">
          <option v-for="row in visibleRows" :key="row.id" :value="row.id">申请 {{ row.id.slice(0, 8) }} · {{ labels[row.status] }}</option>
        </select>
      </label>
      <div v-if="selected" class="record">
        <template v-if="mode==='platform'">
          <h2>{{ labels[selected.status] }} · 任务 {{selected.task_id.slice(0,8)}} · 申请 {{selected.id.slice(0,8)}}</h2>
          <details><summary>申请信息 · 版本 {{selected.version}}</summary><p>任务号 {{selected.task_id}}</p><p>申请号 {{selected.id}}</p></details>
          <p v-for="(note,index) in selected.notes" :key="index"><strong>{{noteLabels[note.kind] || '意见'}}</strong>　{{note.reason}}</p>
        </template>
        <template v-else>
          <div v-if="mode === 'school'" class="record-info">
            <strong>{{ labels[selected.status] }}</strong>
            <span v-if="selected.before && selected.revision">{{ changedFields.length }} 项变动</span>
            <details :key="selected.id">
              <summary>申请 {{ selected.id.slice(0, 8) }}</summary>
              任务 {{ selected.task_id.slice(0, 8) }} · 申请记录版本 {{ selected.version }}
            </details>
          </div>
          <p v-else><span>{{ labels[selected.status] }}</span> · 申请记录版本 {{ selected.version }}</p>
          <p v-for="(note, index) in selected.notes" :key="index">{{ note.reason }}</p>
        </template>
        <table v-if="mode === 'school' && selected.before && selected.revision" class="comparison" aria-label="更正前后对照">
          <thead><tr>
            <th scope="col">项目</th>
            <th scope="col">{{ beforeLabel }} · {{ selected.before.total }} 分</th>
            <th scope="col">{{ selected.status === 'ACTIVATED' ? '已生效更正' : selected.status === 'AWAITING_SCHOOL' ? '待确认更正' : '未获确认的更正' }} · {{ selected.revision.total }} 分</th>
          </tr></thead>
          <tbody>
            <tr v-for="row in changedFields" :key="row.key" class="changed">
              <th scope="row">{{row.label}}<small>有变动</small></th>
              <td>{{row.previous || '未填写'}}</td>
              <td>{{row.next || '未填写'}}</td>
            </tr>
            <tr v-if="unchangedFields.length">
              <td colspan="3"><details :key="selected.id">
                <summary>查看未变的 {{ unchangedFields.length }} 项</summary>
                <dl><template v-for="row in unchangedFields" :key="row.key">
                  <dt>{{ row.label }}</dt><dd>{{ row.previous }}</dd>
                </template></dl>
              </details></td>
            </tr>
          </tbody>
        </table>
        <ReviewCheckSummary v-if="selected.revision" :summary="selected.revision.check_summary" label="更正意见检查" />
        <section v-if="compare && selected.status === 'APPROVED'" aria-label="更正草稿版本对照">
          <h3>核对草稿后再保存</h3>
          <p>本地草稿基于版本 {{ baseVersion }}，服务器当前为版本 {{ selected.version }}</p>
          <p v-for="field in differences" :key="field">{{ fieldLabels[field] }} · 服务器：{{ fieldValue(remote?.[field as keyof ReviewScoreInput]) || '未填写' }}；本地：{{ fieldValue(local?.[field as keyof ReviewScoreInput]) || '未填写' }}</p>
          <p v-if="!differences.length">两份草稿的内容一致</p>
          <button type="button" data-action="keep-local-correction" :disabled="loading || needsRefresh" @click="keepLocal">保留本地内容，继续编辑</button>
          <button type="button" :disabled="loading || needsRefresh" @click="takeRemote">使用服务器草稿</button>
        </section>
        <ReviewFormPane ref="revisionForm" v-if="mode === 'expert' && selected.status === 'APPROVED'" :key="selected.id"
          :locked="pending || loading || needsRefresh || compare || !!confirmation" :saving="pending" :hide-exit="true" :check-target="{ kind: 'correction', id: selected.id }" :draft="seed" :dimensions="dimensions"
          @edited="local = $event" @save="draftAction($event, false)" @submit="(payload, ack) => draftAction(payload, true, ack)" />
        <button v-if="mode === 'expert' && ['REQUESTED','APPROVED'].includes(selected.status)" type="button"
          :disabled="pending || loading || needsRefresh || compare || !!confirmation"
          @click="act('cancel', selected.id, { version: selected.version })">取消申请</button>
      </div>
      <label v-if="canRequest || (mode === 'platform' && selected?.status === 'REQUESTED') || (mode === 'school' && selected?.status === 'AWAITING_SCHOOL')">
        {{ mode === 'expert' ? '申请理由（必填，仅本人和平台可见）' : mode === 'school' ? '确认或驳回理由（必填，仅本校和平台可见）' : '审批理由（必填）' }}
        <textarea ref="reasonInput" v-model="reason" data-correction-reason required maxlength="2000" :disabled="pending || !!confirmation" />
      </label>
      <template v-if="canRequest && baselineConfirmed !== undefined">
        <p>评阅结果已更新，请对照<a href="#review-form-title">新版评阅意见</a>核对申请理由</p>
        <label class="confirm-baseline">
          <input v-model="baselineConfirmed" type="checkbox" data-confirm-baseline :disabled="pending || loading || needsRefresh" />
          已核对新版评分、评语和申请理由
        </label>
      </template>
      <button v-if="canRequest" type="button" data-action="request-real-correction" :disabled="requestDisabled" @click="requestCorrection">申请更正</button>
      <div v-if="mode === 'platform' && selected?.status === 'REQUESTED' && !confirmation" class="work-actions">
        <button class="caution" type="button" :disabled="pending || loading || !reason.trim()" @click="decide('decide', 'REJECT')">驳回申请</button>
        <button class="primary" type="button" :disabled="pending || loading || !reason.trim()" @click="decide('decide', 'APPROVE')">批准更正</button>
      </div>
      <div v-if="mode === 'school' && selected?.status === 'AWAITING_SCHOOL' && !confirmation" class="work-actions school-actions">
        <p v-if="!canCompare" role="alert">更正对照缺失或版本已变更，请刷新本篇结果后核对</p>
        <button class="caution" type="button" :disabled="pending || loading || !canCompare || !reason.trim()" @click="decide('reject')">不予确认</button>
        <button class="primary" type="button" :disabled="pending || loading || !canCompare || !reason.trim()" @click="decide('activate')">{{ unpublished ? '确认更正（暂不发布）' : '确认更正并发布' }}</button>
      </div>
    </template>
    <section @keydown.esc.stop="cancelConfirmation" v-if="confirmation" class="confirmation" aria-label="操作确认">
      <p v-if="mode === 'school' && paperTitle" class="paper-name">{{ paperTitle }} <small>{{ thesisId?.slice(0, 8) }} · {{ beforeLabel }}</small></p>
      <p v-if="confirmation.action==='decide' && selected">
        任务 {{selected.task_id}} · 申请 {{selected.id.slice(0,8)}} · 版本 {{selected.version}}<br>
        {{confirmation.decision==='APPROVE' ? '批准后，专家可提交更正，学校确认后才生效。不会恢复论文阅读权限。' : '驳回后，本次申请结束，原结果保持有效。'}}
      </p>
      <p v-else-if="confirmation.action==='activate' && selected">
        申请 {{selected.id.slice(0,8)}} · <template v-if="selected.before && selected.revision">{{selected.before.total}} 分 → {{selected.revision.total}} 分。</template>
        {{ unpublished ? '确认仅更新评阅结果，仍需另行发布。' : '确认后新版本生效，已发布论文将追加新的发布记录。' }}
      </p>
      <p v-else-if="confirmation.action==='reject'">不予确认后，本次更正结束，原结果继续有效。</p>
      <p v-else>提交后等待学校确认，原结果在确认前继续有效。</p>
      <button type="button" :disabled="pending" @click="act(confirmation.action, confirmation.target, confirmation.body)">确认操作</button>
      <button ref="returnButton" type="button" :disabled="pending" @click="cancelConfirmation">返回核对</button>
    </section>
  </section>
</template>
<style scoped>
.correction-panel { display: grid; gap: .8rem; padding: 1rem; border: 1px solid #dce3e9; background: white; }
.correction-panel h2, .correction-panel h3, .correction-panel p { margin: 0; }
.correction-panel label { display: grid; gap: .5rem; }
.correction-panel .confirm-baseline { display: flex; align-items: center; cursor: pointer }
.correction-panel a { color: var(--color-primary); text-decoration: underline }
.correction-panel > label :is(textarea,select) {border:1px solid #cfd9e5;background:white;border-radius:.4rem;padding:.65rem;max-width:100%;min-width:0}
.correction-panel > label textarea {min-height:6rem}
.correction-panel > button,.correction-panel .work-actions button,.confirmation button {justify-self:start;padding:.5rem .75rem;cursor:pointer;border-radius:.4rem}
.correction-panel > button,.confirmation button {color:var(--color-primary)}
.correction-panel button:disabled {cursor:default}
.correction-panel > button:disabled {opacity:.55}
.correction-panel > h2 {scroll-margin-top:1rem}
.correction-panel > h2,.comparison thead th {font-weight:600;color:#192d43}
.paper-name {font-size:.94rem;font-weight:600;overflow-wrap:anywhere}
.paper-name small,.effect,.record-info {color:#52677f;font-weight:400;font-size:.82rem}
.record-info {display:flex;align-items:baseline;flex-wrap:wrap;gap:.35rem 1rem}
.record-info strong {color:#192d43}
.school-actions {flex-wrap:wrap}
.school-actions [role=alert] {flex-basis:100%;color:#993e21}
.record-info summary,.comparison summary {cursor:pointer;color:var(--color-primary)}
.comparison dl {display:grid;grid-template-columns:auto minmax(0,1fr);gap:.5rem 1rem;margin-top:.6rem}
.comparison dt {color:#506278}
.comparison dd {line-height:1.65}
.comparison {width:100%;margin:.6rem 0;table-layout:fixed;border-collapse:collapse;overflow-wrap:anywhere;font-size:.875rem;text-align:left}
.comparison th,.comparison td {vertical-align:top;border:1px solid #dce4ee;padding:.45rem .7rem;white-space:pre-wrap}
.comparison th {font-weight:500;background:#f5f8fb}
.comparison th:first-child {width:22%}
.comparison small {display:block;color:var(--color-primary)}
.comparison tr.changed td:last-child {background:#edf5ff;color:#184b80}
.approvals {--columns:.75fr 2fr 1.2fr 1.05fr 4.5rem;background:none;border:0;padding:0;color:#344960;font-size:.9rem;grid-template-columns:minmax(0,1fr)}
.approvals [role=alert] {color:#993e21}
.request-list,.approvals .record {border:1px solid #dce4ee;border-radius:.5rem;background:white;overflow:auto}
.request-list {max-height:max(13rem,38dvh)}
.request-list .work-columns {position:sticky;top:0}
.request-list .work-row {width:100%;text-align:left;cursor:pointer}
.request-list [aria-pressed=true] {background:#edf5ff;box-shadow:inset 3px 0 var(--color-primary)}
.view {text-align:right;color:var(--color-primary)}
.excerpt {white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.approvals .record {padding:1rem;display:grid;gap:.65rem;overflow-wrap:anywhere}
.approvals .record h2 {font-size:1rem;font-weight:600}
.approvals details {color:#52677f;font-size:.84rem}
.approvals summary {cursor:pointer}
.confirmation button {margin-top:.5rem}
.confirmation button:first-of-type {background:var(--color-primary);color:white}
@media(max-width:900px){.request-list .work-row{padding-inline:.8rem}.view{display:none}}
.confirmation {padding:1rem;border:1px solid #bb8b3b;background:#fff8ed;overflow-wrap:anywhere}
@media (max-width: 700px) {
  .comparison dl {grid-template-columns:minmax(0,1fr);gap:.25rem}
  .comparison dt {font-weight:600}
  .comparison th:first-child {width:25%}
  .comparison th,.comparison td {padding:.4rem}
}
</style>
