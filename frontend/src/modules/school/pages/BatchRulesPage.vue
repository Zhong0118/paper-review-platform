<script setup lang="ts">
import BatchDeadlines from '../components/BatchDeadlines.vue'
import BatchProgramPin from '../components/BatchProgramPin.vue'
import BatchCloseout from '../components/BatchCloseout.vue'
import { batchStatusLabels as statusLabels } from '../batches'
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowDown, Refresh, Search } from '@element-plus/icons-vue'
import {
  archiveBatch, closeBatch, createBatch, getSchoolReviewRule, listBatches, openBatch, updateBatch,
  type ReviewBatch,
} from '@/api/schoolOperations'
import BlindRail from '@/components/app/BlindRail.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'
import type { ReviewRule } from '@/api/review'

const demoEnabled = import.meta.env.VITE_DEMO_MODE === 'true'
const authStore = useAuthStore()
const route = useRoute(), router = useRouter()
const rows = ref<ReviewBatch[]>([])
const search = ref('')
const status = ref('')
const editor = ref<HTMLElement>()
const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  return rows.value.filter(row => (!status.value || row.status===status.value) &&
    [row.name,row.code].some(value => value.toLowerCase().includes(q)))
})
function focusForm() {
  void nextTick(() => editor.value?.querySelector('input')?.focus())
}
const rule = ref<ReviewRule | null>(null)
const ruleError = ref('')
type Panel = 'deadlines' | 'program' | 'closeout'
const panel = ref<{ batchId: string; kind: Panel } | null>(null)
const panelTrigger = ref<HTMLButtonElement>()
const closeoutId = computed(() => panel.value?.kind === 'closeout' ? panel.value.batchId : undefined)
const closeoutGroup = computed(() => route.query.closeout === closeoutId.value && typeof route.query.group === 'string'
  ? route.query.group : undefined)
const panelBusy = ref(false)
const loading = ref(!demoEnabled)
const saving = ref(false)
const busy = computed(() => loading.value || saving.value || panelBusy.value)
const listError = ref('')
const actionError = ref('')
const feedback = ref('')
const formMode = ref<'create' | 'edit' | null>(null)
const editing = ref<ReviewBatch | null>(null)
const form = reactive({ code: '', name: '', startAt: '', endAt: '' })
const scoreRules = [['选题价值', 15], ['文献与理论基础', 15], ['研究方法', 20], ['创新性', 25], ['研究成果与工作量', 15], ['写作与学术规范', 10]] as const

function canConfigure(row: ReviewBatch) {
  return row.status === 'OPEN' || row.status === 'DRAFT'
}

function togglePanel(row: ReviewBatch, kind: Panel, event: Event) {
  if (busy.value || formMode.value) return
  const current = panel.value
  const collapse = current?.batchId === row.id && (current.kind === 'closeout') === (kind === 'closeout')
  panel.value = collapse ? null : { batchId: row.id, kind }
  panelTrigger.value = event.currentTarget as HTMLButtonElement
}

function closePanel() {
  if (panelBusy.value) return
  panel.value = null
  panelTrigger.value?.focus()
}

watch(filtered, items => {
  if (panel.value && !items.some(row => row.id === panel.value?.batchId)) panel.value = null
})

function rememberCloseout(group?: string) {
  const closeout = closeoutId.value
  if (route.query.closeout === closeout && route.query.group === group) return
  void router.replace({ query: { ...route.query, closeout, group } })
}
watch(closeoutId, (id, previous) => {
  if (previous && !id) rememberCloseout()
})
// Restore only a batch present in the freshly authorized list.
watch([rows, () => route.query.closeout], async ([items, id]) => {
  if (demoEnabled || loading.value || listError.value) return
  if (id === undefined) {
    if (closeoutId.value) panel.value = null
    return
  }
  if (id === closeoutId.value) return
  if (typeof id !== 'string' || !items.some(row => row.id === id)) {
    actionError.value = '未找到可核对的批次，请重新选择'
    rememberCloseout()
    return
  }
  panel.value = { batchId: id, kind: 'closeout' }
  await nextTick()
  panelTrigger.value = document.querySelector<HTMLButtonElement>('[data-action="batch-closeout"][aria-expanded="true"]') ?? undefined
  panelTrigger.value?.focus()
}, { flush: 'post' })

async function settingsSaved(row: ReviewBatch) {
  panel.value = null
  feedback.value = '“' + row.name + '”的设置已保存。'
  await loadBatches()
}

function errorText(error: unknown) {
  const response = (error as {response?: {status?: number; data?: {message?: string}}})?.response
  if (response?.data?.message) return response.data.message
  if (response?.status === 409) return '数据已变更，请刷新后重试。'
  return error instanceof Error ? error.message : '操作未完成，请重试。'
}

async function loadRule() {
  if (demoEnabled) return
  rule.value = null
  ruleError.value = ''
  try { rule.value = await getSchoolReviewRule() }
  catch (error) { ruleError.value = errorText(error) }
}

function toLocal(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function toIso(value: string) {
  return value ? new Date(value).toISOString() : null
}

async function loadBatches() {
  if (demoEnabled) return true
  loading.value = true
  listError.value = ''
  rows.value = []
  try {
    rows.value = await listBatches()
    return true
  } catch (error) {
    listError.value = errorText(error)
    return false
  } finally {
    loading.value = false
  }
}

function refreshBatches() {
  panel.value = null
  actionError.value = ''
  feedback.value = ''
  void loadBatches()
}

function openCreate() {
  panel.value = null
  editing.value = null
  Object.assign(form, { code: '', name: '', startAt: '', endAt: '' })
  actionError.value = ''
  feedback.value = ''
  formMode.value = 'create'
  focusForm()
}

function openEdit(row: ReviewBatch) {
  panel.value = null
  editing.value = row
  Object.assign(form, { code: row.code, name: row.name, startAt: toLocal(row.start_at), endAt: toLocal(row.end_at) })
  actionError.value = ''
  feedback.value = ''
  formMode.value = 'edit'
  focusForm()
}

async function submitBatch() {
  if (saving.value || !formMode.value) return
  if (!form.name.trim() || (formMode.value === 'create' && !form.code.trim())) {
    actionError.value = '请填写批次代码和名称。'
    return
  }
  if (form.startAt && form.endAt && form.endAt <= form.startAt) {
    actionError.value = '结束时间应晚于开始时间。'
    return
  }
  saving.value = true
  actionError.value = ''
  feedback.value = ''
  try {
    const body = { name: form.name.trim(), start_at: toIso(form.startAt), end_at: toIso(form.endAt) }
    if (formMode.value === 'create') {
      await createBatch({ code: form.code.trim(), ...body }, { idempotencyKey: crypto.randomUUID(), handlesConflict:true })
    } else if (editing.value) {
      await updateBatch(editing.value.id, { ...body, expected_version: editing.value.version })
    }
    formMode.value = null
    editing.value = null
    search.value = status.value = ''
    feedback.value = '“' + body.name + '”已保存。'
    await loadBatches()
  } catch (error) {
    actionError.value = errorText(error)
    if ((error as { response?: { status?: number } })?.response?.status === 409) {
      if (formMode.value === 'edit') {
        formMode.value = null
        editing.value = null
      }
      await loadBatches()
    }
  } finally {
    saving.value = false
  }
}

async function runCommand(row: ReviewBatch, action: 'OPEN' | 'CLOSE_SUBMISSIONS' | 'ARCHIVE') {
  if (busy.value || formMode.value || !row.allowed_actions.includes(action)) return
  if (action === 'CLOSE_SUBMISSIONS' && !window.confirm(
    `确认关闭“${row.name}”的新增入口？关闭后不能重新开放。学生不能再新建论文，已有草稿仍可编辑和提交。`,
  )) return
  if (action === 'ARCHIVE' && !window.confirm(
    `确认归档“${row.name}”？归档后不能重新开放。请核对收尾清单，未结异议和待确认的更正仍需单独办理。`,
  )) return
  saving.value = true
  actionError.value = ''
  feedback.value = ''
  try {
    const options = { idempotencyKey: crypto.randomUUID(), handlesConflict:true }
    if (action === 'OPEN') await openBatch(row.id, row.version, options)
    else if (action === 'CLOSE_SUBMISSIONS') await closeBatch(row.id, row.version, options)
    else await archiveBatch(row.id, row.version, options)
    feedback.value = '“' + row.name + '”' + ({OPEN:'已开放', CLOSE_SUBMISSIONS:'已关闭新增', ARCHIVE:'已归档'})[action] + '。'
    await loadBatches()
  } catch (error) {
    const response = (error as {response?: {status?: number; data?: {code?: string}}})?.response
    const operation = {OPEN:'开放', CLOSE_SUBMISSIONS:'关闭新增', ARCHIVE:'归档'}[action]
    actionError.value = '“' + row.name + '”未能' + operation + '。' + errorText(error)
    if (action === 'OPEN' && response?.data?.code === 'RESOURCE_CONFLICT') {
      actionError.value += '，请在本批资格名单中核对。'
    }
    if (response?.status === 409) {
      await loadBatches()
      if (action === 'ARCHIVE' && response.data?.code === 'STATE_TRANSITION_DENIED' &&
          filtered.value.some(item => item.id === row.id && item.status === 'SUBMISSION_CLOSED')) {
        panel.value = {batchId: row.id, kind:'closeout'}
      }
    }
  } finally {
    saving.value = false
  }
}

onMounted(() => { void loadBatches(); void loadRule() })
</script>

<template>
  <PortalLayout :menu-items="portalMenus('school_reviewer', demoEnabled)" active-path="/school/batch-rules" :context-label="'学校端 · ' + (authStore.user?.tenantCode ?? '本校')" :user-name="authStore.user?.displayName ?? '学校管理员'">
    <div class="rules-page">
      <PageHeader v-if="demoEnabled" title="批次与评审规则" description="关闭新增后，已有论文仍可继续提交和评审。全部论文完成或终止后可归档。" />
      <header v-else class="work-tools">
        <h1>批次与评审规则</h1>
        <div class="batch-filters">
          <label><Search aria-hidden="true" /><input type="search" data-batch-search v-model="search" :disabled="panelBusy" aria-label="查找批次" placeholder="批次名称或代码"></label>
          <select data-batch-status v-model="status" :disabled="panelBusy" aria-label="批次状态">
            <option value="">全部状态</option>
            <option v-for="(name,key) in statusLabels" :key="key" :value="key">{{name}}</option>
          </select>
        </div>
        <button type="button" class="refresh" data-action="reload-batches" aria-label="刷新批次" title="刷新批次" :disabled="busy || !!formMode" @click="refreshBatches"><Refresh aria-hidden="true" /></button>
        <button type="button" class="primary" data-action="new-batch" :disabled="busy || !!formMode" @click="openCreate">建立批次</button>
      </header>
      <BlindRail v-if="demoEnabled" audience="本校送审批次" hidden-from="其他学校批次和专家身份" stage="学校配置" />
      <template v-if="demoEnabled">
        <p class="note">甲方演示规则：以下数值仅用于演示，仅当前演示批次生效。</p>
        <section class="rule-sheet"><header><span>ACTIVE RULE VERSION</span><h2>DEMO-2026-SPRING-v1</h2></header><p>目标专家数 1 · 单篇任务费用 ¥300 · 六维百分制</p><div class="score-rules"><article v-for="([label, score], index) in scoreRules" :key="label" data-score-rule><span>{{ String(index + 1).padStart(2, '0') }}</span><strong>{{ label }}</strong><b>{{ score }} 分</b></article></div></section>
      </template>
      <template v-else>
        <details v-if="rule" class="rule-sheet" data-review-rule>
          <summary>评分规则 · {{rule.dimensions.length}} 个维度 · {{rule.dimensions.reduce((sum,item)=>sum+item.max_score,0)}} 分</summary>
          <header><span>固定试点评审规则 · 只读</span><h2>{{ rule.version }}</h2></header>
          <p>目标专家数 {{ rule.required_experts }} · {{ rule.dimensions.reduce((sum, item) => sum + item.max_score, 0) }} 分</p>
          <div class="score-rules"><article v-for="item in rule.dimensions" :key="item.key" data-score-rule><strong>{{ item.label }}</strong><b>{{ item.max_score }} 分</b></article></div>
          <p>评分档位：{{ rule.bands.map(item => `${item.min}–${item.max} ${item.label}`).join('；') }}</p>
          <p>“修改后通过”是评分档位，不代表平台已验收修改稿。</p>
        </details>
        <p v-else-if="ruleError" role="alert">评审规则加载失败：{{ ruleError }} <button type="button" @click="loadRule">重试</button></p>
        <p v-else role="status">正在加载评审规则…</p>
        <section ref="editor" v-if="formMode" @keydown.esc="!saving && (formMode=null)" class="batch-form">
          <h2>{{ formMode === 'create' ? '建立批次' : '编辑批次 · ' + editing?.code }}</h2>
          <label v-if="formMode === 'create'">批次代码<input v-model="form.code" data-field="batch-code" autocomplete="off"></label>
          <label>批次名称<input v-model="form.name" data-field="batch-name"></label>
          <label>开始时间（本地）<input v-model="form.startAt" data-field="start-at" type="datetime-local"></label>
          <label>结束时间（本地）<input v-model="form.endAt" data-field="end-at" type="datetime-local"></label>
          <div class="work-actions"><button type="button" :disabled="saving" @click="formMode = null">取消</button><button type="button" class="primary" data-action="submit-batch" :disabled="saving" @click="submitBatch">{{ saving ? '保存中…' : '保存批次' }}</button></div>
        </section>
        <p v-if="actionError" role="alert">{{ actionError }}</p>
        <p v-if="feedback" role="status" class="feedback">{{ feedback }}</p>
        <p v-if="loading" role="status">正在加载批次…</p>
        <p v-else-if="listError" role="alert">{{ listError }}</p>
        <p v-else-if="rows.length === 0" class="empty">尚无送审批次，可建立首个批次。</p>
        <p v-else-if="!filtered.length" class="work-empty">没有符合条件的批次 <button type="button" @click="search=status=''">清除筛选</button></p>
        <div v-else class="batch-list">
          <div class="work-columns"><span>批次名称 / 代码</span><span>状态</span><span>起止时间（本地）</span><span>任务期限</span><span>操作</span></div>
          <article v-for="row in filtered" :key="row.id" :data-batch-row="row.id" :class="{selected:panel?.batchId===row.id || editing?.id===row.id && formMode==='edit'}">
            <div class="work-row">
              <div><strong>{{row.name}}</strong><small>{{row.code}}</small></div>
              <span class="work-badge" :class="{active:row.status==='OPEN'}">{{statusLabels[row.status]}}</span>
              <div v-if="row.start_at || row.end_at">
                <small>{{row.start_at ? new Date(row.start_at).toLocaleString() : '未设开始时间'}}</small>
                <small>至 {{row.end_at ? new Date(row.end_at).toLocaleString() : '未设结束时间'}}</small>
              </div>
              <span v-else>未设起止时间</span>
              <div>接单 {{row.accept_days ? row.accept_days+' 天' : '不限期'}}<small>评阅 {{row.review_days ? row.review_days+' 天' : '不限期'}}</small></div>
              <div class="work-actions" role="group" :aria-label="row.name + '的操作'" :inert="busy || !!formMode">
                <RouterLink :to="{path:'/school/members',query:{batchId:row.id}}">资格名单</RouterLink>
                <button type="button" data-action="batch-closeout" :aria-expanded="panel?.batchId===row.id && panel.kind==='closeout'"
                  @click="togglePanel(row,'closeout',$event)">收尾核对</button>
                <button type="button" data-action="batch-settings" :aria-expanded="panel?.batchId===row.id && panel.kind!=='closeout'"
                  @click="togglePanel(row,canConfigure(row)?'deadlines':'program',$event)">
                  {{canConfigure(row) ? '设置' : '目录'}}<ArrowDown aria-hidden="true" />
                </button>
                <button v-if="row.allowed_actions.includes('EDIT')" type="button" data-action="edit-batch" @click="openEdit(row)">编辑</button>
                <button v-if="row.allowed_actions.includes('OPEN')" type="button" data-action="open-batch" @click="runCommand(row, 'OPEN')">开放</button>
                <button v-if="row.allowed_actions.includes('CLOSE_SUBMISSIONS')" type="button" class="caution" data-action="close-batch" @click="runCommand(row, 'CLOSE_SUBMISSIONS')">关闭新增</button>
                <button v-if="row.allowed_actions.includes('ARCHIVE')" type="button" class="caution" data-action="archive-batch" @click="runCommand(row, 'ARCHIVE')">归档</button>
              </div>
            </div>
            <Transition name="closeout">
              <div v-if="panel?.batchId === row.id" @keydown.esc="closePanel">
                <BatchCloseout v-if="panel.kind==='closeout'" :batch-id="row.id" :batch-name="row.name"
                  :group="closeoutGroup" @group="rememberCloseout" />
                <section v-else class="settings" :aria-label="row.name+'的设置'">
                  <header>
                    <strong>{{row.name}} <small>版本 {{row.version}}</small></strong>
                    <div v-if="canConfigure(row)" class="work-tabs" role="group" aria-label="批次设置">
                      <button type="button" :disabled="panelBusy" :aria-pressed="panel.kind==='deadlines'" @click="panel.kind='deadlines'">任务期限</button>
                      <button type="button" :disabled="panelBusy" :aria-pressed="panel.kind==='program'" @click="panel.kind='program'">校内目录</button>
                    </div>
                    <button type="button" :disabled="panelBusy" @click="closePanel">收起</button>
                  </header>
                  <KeepAlive>
                    <BatchDeadlines v-if="panel.kind==='deadlines'" :batch="row" @busy="panelBusy=$event" @saved="settingsSaved(row)" />
                    <BatchProgramPin v-else :batch="row" @busy="panelBusy=$event" @saved="settingsSaved(row)" />
                  </KeepAlive>
                </section>
              </div>
            </Transition>
          </article>
        </div>
      </template>
    </div>
  </PortalLayout>
</template>

<style scoped>
.closeout-enter-active,.closeout-leave-active{transition:opacity .16s,transform .16s}.closeout-enter-from,.closeout-leave-to{opacity:0;transform:translateY(-4px)}
.rules-page{display:grid;grid-template-columns:minmax(0,1fr);gap:1rem}.note{margin:0;padding:.8rem 1rem;border-left:4px solid #bd9a41;background:#fcf8ea;color:#5b4c2d;font-size:.78rem;line-height:1.5}.batch-form{display:grid;gap:.7rem;padding:1.1rem;border:1px solid #dce4ee;background:#f6f9fc;grid-template-columns:repeat(auto-fit,minmax(min(12rem,100%),1fr))}.batch-form h2{margin:0;font-size:1rem}.batch-form label{display:grid;gap:.25rem;font-size:.78rem}.batch-form input{padding:.55rem;border:1px solid #b8c8d2;border-radius:.25rem;font:inherit}.feedback{color:#28642d}.rule-sheet{padding:1rem}.rule-sheet h2{margin:.2rem 0}.score-rules{display:grid;grid-template-columns:repeat(6,1fr)}.score-rules article{display:grid;gap:.25rem;padding:.8rem;border-right:1px solid #e3e8ec}.score-rules strong{font-size:.72rem}.score-rules b{color:#1b4f8a;font-size:.75rem}button:disabled{opacity:.55;cursor:not-allowed}@media(max-width:950px){.score-rules{grid-template-columns:repeat(2,1fr)}}
.batch-list { --columns:minmax(0,1.3fr) 6.3rem minmax(9.5rem,1fr) 6.5rem 17rem; }
.batch-list .work-row {padding-block:.75rem}
.work-row .work-actions {gap:.25rem .8rem}
.work-row .work-actions[inert] {opacity:.5}
.work-actions :is(button,a) {display:inline-flex;align-items:center;gap:.2rem}
.work-actions svg {width:.8rem;height:.8rem}
.work-actions [aria-expanded=true] svg {transform:rotate(180deg)}
.selected > .work-row {background:#f2f7fd;box-shadow:inset 3px 0 var(--color-primary)}
.settings {padding:0 1rem 1rem;background:#f6f9fc;border-bottom:1px solid var(--color-border);font-size:.875rem}
.settings header {display:flex;align-items:center;gap:.6rem 1.25rem;flex-wrap:wrap;padding:.45rem 0;border-bottom:1px solid var(--color-border)}
.settings strong {overflow-wrap:anywhere}
.settings small {color:var(--color-text-secondary);margin-left:.3rem;font-weight:400}
.settings .work-tabs {border:0;gap:1.25rem}
.settings header > button {margin-left:auto;color:var(--color-primary)}
.settings button,.work-empty button {cursor:pointer}
.work-empty button {color:var(--color-primary);text-decoration:underline}
.batch-filters {display:grid;min-width:0;grid-template-columns:minmax(0,1fr) auto;gap:.55rem}
.batch-filters label {position:relative;min-width:0}
.batch-filters svg,.refresh svg {width:1rem;height:1rem}
.batch-filters svg {position:absolute;left:.75rem;top:.675rem;color:var(--color-blind-rail);pointer-events:none}
.batch-filters input[type=search] {padding-left:2.2rem}
.work-tools .refresh {display:grid;place-items:center;width:2.35rem;padding:0}
.rule-sheet {background:#f6f9fc; padding:.55rem 1rem; font-size:.85rem; color:#485e76}
summary {cursor:pointer; color:var(--color-primary);}
.rule-sheet header {margin-top:1rem;}
.batch-form h2,.batch-form .work-actions {grid-column:1/-1;}
.batch-form input {background:white; min-width:0;}
.batch-form .primary {padding:.4rem 1rem;border-radius:.35rem;}
.empty {text-align:center; padding:2rem;color:#52677f;}
@media(max-width:1090px) {
  .batch-list {--columns:1fr auto}
  .batch-list .work-columns {display:none}
  .work-row > :nth-child(n+3) {grid-column:1/-1}
  .work-row > :is(:nth-child(3),:nth-child(4)) {display:flex;align-items:baseline;gap:.2rem .6rem;flex-wrap:wrap;font-size:.82rem;color:#52677f}
  .work-row .work-actions {justify-content:start}
}
@media(max-width:900px) {
  .batch-filters {order:2;flex:1 1 100%}
  .batch-filters input[type=search] {width:100%}
  .batch-list .work-row {padding-inline:.55rem}
  .settings {padding-inline:.65rem}
  .settings .work-tabs {order:1;width:100%}
}
@media(prefers-reduced-motion:reduce) {
  .closeout-enter-active,.closeout-leave-active {transition:none}
}

</style>
