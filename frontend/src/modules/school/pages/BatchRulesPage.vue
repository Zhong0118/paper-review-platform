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

// 关闭新增和归档不能撤回，先在对话框中核对批次与后果。
const confirming = ref<{ row: ReviewBatch; action: 'CLOSE_SUBMISSIONS' | 'ARCHIVE' }>()
const confirmDialog = ref<HTMLDialogElement>()
async function askCommand(row: ReviewBatch, action: 'CLOSE_SUBMISSIONS' | 'ARCHIVE') {
  if (busy.value || formMode.value || !row.allowed_actions.includes(action)) return
  confirming.value = { row, action }
  await nextTick()
  confirmDialog.value?.showModal?.()
}
function dismissCommand() {
  confirmDialog.value?.close?.()
  confirming.value = undefined
}
function confirmCommand() {
  const command = confirming.value
  dismissCommand()
  if (command) void runCommand(command.row, command.action)
}

async function runCommand(row: ReviewBatch, action: 'OPEN' | 'CLOSE_SUBMISSIONS' | 'ARCHIVE') {
  if (busy.value || formMode.value || !row.allowed_actions.includes(action)) return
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
          <header><h2>{{ rule.version }}</h2><span>固定试点评审规则 · 只读</span></header>
          <p>目标专家数 {{ rule.required_experts }} · {{ rule.dimensions.reduce((sum, item) => sum + item.max_score, 0) }} 分</p>
          <div class="score-rules"><article v-for="item in rule.dimensions" :key="item.key" data-score-rule><strong>{{ item.label }}</strong><b>{{ item.max_score }} 分</b></article></div>
          <p>评分档位：{{ rule.bands.map(item => `${item.min}–${item.max} ${item.label}`).join('；') }}</p>
          <p>“修改后通过”是评分档位，不代表平台已验收修改稿。</p>
        </details>
        <p v-else-if="ruleError" class="work-note danger" role="alert">评审规则加载失败：{{ ruleError }} <button type="button" @click="loadRule">重试</button></p>
        <p v-else class="work-note" role="status">正在加载评审规则…</p>
        <section ref="editor" v-if="formMode" @keydown.esc="!saving && (formMode=null)" class="batch-form">
          <h2>{{ formMode === 'create' ? '建立批次' : '编辑批次 · ' + editing?.code }}</h2>
          <label v-if="formMode === 'create'">批次代码<input v-model="form.code" data-field="batch-code" autocomplete="off"></label>
          <label>批次名称<input v-model="form.name" data-field="batch-name"></label>
          <label>开始时间（本地）<input v-model="form.startAt" data-field="start-at" type="datetime-local"></label>
          <label>结束时间（本地）<input v-model="form.endAt" data-field="end-at" type="datetime-local"></label>
          <div class="work-actions"><button type="button" :disabled="saving" @click="formMode = null">取消</button><button type="button" class="primary" data-action="submit-batch" :disabled="saving" @click="submitBatch">{{ saving ? '保存中…' : '保存批次' }}</button></div>
        </section>
        <p v-if="actionError" class="work-note danger" role="alert">{{ actionError }}</p>
        <p v-if="feedback" role="status" class="work-note success">{{ feedback }}</p>
        <p v-if="loading" class="work-empty" role="status">正在加载批次…</p>
        <p v-else-if="listError" class="work-note danger" role="alert">{{ listError }}</p>
        <p v-else-if="rows.length === 0" class="work-empty">尚无送审批次，可建立首个批次。</p>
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
                <button v-if="row.allowed_actions.includes('CLOSE_SUBMISSIONS')" type="button" class="caution" data-action="close-batch" @click="askCommand(row, 'CLOSE_SUBMISSIONS')">关闭新增</button>
                <button v-if="row.allowed_actions.includes('ARCHIVE')" type="button" class="caution" data-action="archive-batch" @click="askCommand(row, 'ARCHIVE')">归档</button>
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
        <dialog v-if="confirming" ref="confirmDialog" role="alertdialog" aria-labelledby="batch-command-title" aria-describedby="batch-command-effect" @cancel.prevent="dismissCommand">
          <h2 id="batch-command-title">{{ confirming.action === 'ARCHIVE' ? '归档批次' : '关闭新增入口' }}</h2>
          <p class="target"><strong>{{ confirming.row.name }}</strong><small>{{ confirming.row.code }} · {{ statusLabels[confirming.row.status] }}</small></p>
          <ul v-if="confirming.action === 'ARCHIVE'" id="batch-command-effect">
            <li>归档后不能重新开放</li>
            <li>请先核对收尾清单，仍有未发布论文时无法归档</li>
            <li>未结异议和待确认的更正不阻止归档，仍需单独办理</li>
          </ul>
          <ul v-else id="batch-command-effect">
            <li>关闭后不能重新开放</li>
            <li>学生不能再新建论文</li>
            <li>已有草稿仍可编辑和提交</li>
          </ul>
          <footer>
            <button type="button" autofocus data-action="cancel-batch-command" @click="dismissCommand">取消</button>
            <button type="button" class="destructive" data-action="confirm-batch-command" @click="confirmCommand">{{ confirming.action === 'ARCHIVE' ? '确认归档' : '确认关闭新增' }}</button>
          </footer>
        </dialog>
      </template>
    </div>
  </PortalLayout>
</template>

<style scoped>
.rules-page { display:grid; grid-template-columns:minmax(0,1fr); gap:1rem; color:var(--color-text-body); font-size:.875rem; font-variant-numeric:tabular-nums; }
button:disabled { opacity:.55; cursor:not-allowed; }
summary { color:var(--color-primary); cursor:pointer; }
summary:hover { color:var(--color-primary-active); }

/* 工具栏 */
.batch-filters { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:.55rem; min-width:0; }
.batch-filters label { position:relative; min-width:0; }
.batch-filters svg, .refresh svg { width:1rem; height:1rem; }
.batch-filters svg { position:absolute; left:.75rem; top:calc((var(--control-height) - 1rem) / 2); color:var(--color-text-tertiary); pointer-events:none; }
.batch-filters input[type=search] { padding-left:2.2rem; }
.work-tools .refresh { display:grid; place-items:center; width:var(--control-height); padding:0; }

/* 评分规则：只读参考 */
.rule-sheet { padding:.625rem 1rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-surface-header); }
.rule-sheet summary { font-weight:550; }
.rule-sheet header { display:flex; align-items:baseline; flex-wrap:wrap; gap:.25rem .75rem; margin-top:.75rem; }
.rule-sheet h2 { color:var(--color-text-strong); font-family:var(--font-data); font-size:.875rem; font-weight:600; }
.rule-sheet :is(header span,p) { color:var(--color-text-secondary); font-size:.8125rem; line-height:1.7; }
.score-rules { display:grid; grid-template-columns:repeat(6,minmax(0,1fr)); gap:1px; margin-block:.75rem; overflow:hidden; border:1px solid var(--color-border); border-radius:var(--radius-sm); background:var(--color-border-subtle); }
.score-rules article { display:flex; flex-direction:column; justify-content:space-between; gap:.25rem; padding:.625rem .75rem; background:var(--color-bg); }
.score-rules strong { color:var(--color-text-secondary); font-size:.8125rem; font-weight:400; }
.score-rules b { color:var(--color-text-strong); font-weight:600; }

/* 建立与编辑 */
.batch-form { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(12rem,100%),1fr)); gap:.75rem 1rem; padding:1rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-surface-header); }
.batch-form :is(h2,.work-actions) { grid-column:1/-1; }
.batch-form h2 { color:var(--color-text-strong); font-size:1rem; font-weight:600; }
.batch-form label { display:grid; gap:.375rem; min-width:0; color:var(--color-text-primary); font-size:.8125rem; font-weight:550; }
.batch-form input { width:100%; min-width:0; min-height:var(--control-height); padding:.375rem .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); font-size:.875rem; font-weight:400; transition:border-color var(--duration-fast); }
.batch-form input:hover { border-color:var(--color-border-hover); }
.batch-form input:focus-visible { border-color:var(--color-focus); outline-offset:0; }
.batch-form .work-actions button { min-height:var(--control-height); }

/* 批次 */
.batch-list { --columns:minmax(0,1.3fr) 6.3rem minmax(9.5rem,1fr) 6.5rem 17rem; }
.batch-list .work-row { padding-block:.75rem; }
.work-row .work-actions { gap:.25rem .8rem; }
.work-row .work-actions[inert] { opacity:.5; }
.work-actions :is(button,a) { display:inline-flex; align-items:center; gap:.2rem; }
.work-actions svg { width:.8rem; height:.8rem; transition:transform var(--duration-fast) var(--ease-standard); }
.work-actions [aria-expanded=true] svg { transform:rotate(180deg); }
.selected > .work-row { background:var(--color-surface-selected); box-shadow:inset 2px 0 var(--color-primary); }
.settings { padding:0 1rem 1rem; border-bottom:1px solid var(--color-border); background:var(--color-surface-header); }
.settings header { display:flex; align-items:center; flex-wrap:wrap; gap:.6rem 1.25rem; padding:.45rem 0; border-bottom:1px solid var(--color-border); }
.settings strong { color:var(--color-text-strong); font-weight:600; overflow-wrap:anywhere; }
.settings small { margin-left:.3rem; color:var(--color-text-secondary); font-size:.8125rem; font-weight:400; }
.settings .work-tabs { gap:1.25rem; border:0; }
.settings header > button { min-height:2rem; margin-left:auto; color:var(--color-primary); font-weight:550; }
.settings header > button:enabled:hover { text-decoration:underline; text-underline-offset:.25em; }
.settings button, .work-empty button { cursor:pointer; }
.work-empty button { color:var(--color-primary); font-weight:550; text-decoration:underline; text-underline-offset:.2em; }
.closeout-enter-active, .closeout-leave-active { transition:opacity var(--duration-fast),transform var(--duration-fast); }
.closeout-enter-from, .closeout-leave-to { opacity:0; transform:translateY(-4px); }

/* 不可撤回操作的确认 */
dialog { width:min(28rem,calc(100vw - 2rem)); max-height:90dvh; margin:auto; padding:1.25rem 1.5rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); box-shadow:var(--shadow-lg); color:var(--color-text-body); line-height:1.65; }
dialog::backdrop { background:var(--color-overlay); }
dialog h2 { color:var(--color-text-strong); font-size:1.125rem; font-weight:600; }
.target { margin-top:.75rem; padding:.625rem .875rem; border:1px solid var(--color-border); border-radius:var(--radius-sm); background:var(--color-surface-header); overflow-wrap:anywhere; }
.target strong { display:block; color:var(--color-text-strong); font-weight:600; }
.target small { color:var(--color-text-secondary); font-size:.8125rem; }
dialog ul { margin:.75rem 0 0; padding-left:1.15rem; list-style:disc; }
dialog li + li { margin-top:.25rem; }
dialog li:first-child { color:var(--color-danger); font-weight:550; }
dialog footer { display:flex; justify-content:flex-end; gap:.625rem; margin-top:1.25rem; }
dialog footer button { min-height:2.5rem; padding:0 1rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); font-weight:550; cursor:pointer; transition:background-color var(--duration-fast),border-color var(--duration-fast); }
dialog footer button:hover { border-color:var(--color-border-hover); background:var(--color-surface-hover); }
dialog footer .destructive { border-color:var(--color-danger); background:var(--color-danger); color:var(--color-text-inverse); }
dialog footer .destructive:hover { border-color:var(--color-danger-hover); background:var(--color-danger-hover); }

@media(max-width:1090px) {
  .batch-list { --columns:1fr auto; }
  .batch-list .work-columns { display:none; }
  .batch-list article:first-of-type { border-top:1px solid var(--color-border); }
  .work-row > :nth-child(n+3) { grid-column:1/-1; }
  .work-row > :is(:nth-child(3),:nth-child(4)) { display:flex; align-items:baseline; flex-wrap:wrap; gap:.2rem .6rem; color:var(--color-text-secondary); font-size:.8125rem; }
  .work-row .work-actions { justify-content:start; }
}
@media(max-width:950px) {
  .score-rules { grid-template-columns:repeat(3,minmax(0,1fr)); }
}
@media(max-width:900px) {
  .batch-filters { order:2; flex:1 1 100%; }
  .batch-filters input[type=search] { width:100%; }
  .batch-list .work-row { padding-inline:.5rem; }
  .settings { padding-inline:.5rem; }
  .settings .work-tabs { order:1; width:100%; }
}
@media(max-width:640px) {
  .score-rules { grid-template-columns:repeat(2,minmax(0,1fr)); }
  dialog { padding:1rem; }
  dialog footer button { flex:1; }
}

/* 仅演示模式 */
.note { margin:0; padding:.8rem 1rem; border:1px solid var(--color-status-warning-border); border-radius:var(--radius-sm); background:var(--color-status-warning-bg); color:var(--color-status-warning-fg); font-size:.8125rem; line-height:1.5; }
</style>
