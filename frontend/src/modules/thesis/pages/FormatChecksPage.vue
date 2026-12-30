<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { Download, FolderOpened, Refresh } from '@element-plus/icons-vue'
import { isAxiosError } from 'axios'
import * as api from '@/api/formatRuns'
import { apiErrorCode } from '@/api/errors'
import type { FormatRules } from '@/api/sensitiveChecks'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const school = computed(() => auth.user?.role === 'school_reviewer')
const batch = ref(school.value)
const config = shallowRef<api.RuleInfo>()
const records = shallowRef<api.RunSummary[]>([])
const total = ref(0), offset = ref(0)
const result = shallowRef<api.FormatRun>()
const file = shallowRef<File>(), roster = shallowRef<File>()
const title = ref(''), english = ref(''), number = ref('')
const fileKey = ref(0), pending = ref(''), error = ref(''), onlyFailed = ref(false)
const sourcePicker = ref<HTMLInputElement>(), form = ref<HTMLFormElement>(), heading = ref<HTMLElement>()
const rows = computed(() => result.value?.items.map((item, i) => ({ item, i })).filter(r => !onlyFailed.value || r.item.error))
const time = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Shanghai', hour12: false })
let source: File | undefined, sourceIndex: number | undefined
let key = ''
let controller = new AbortController()

function describe(rules: FormatRules) {
  return [rules.min_pages && '至少 ' + rules.min_pages + ' 页', rules.max_pages && '最多 ' + rules.max_pages + ' 页',
    rules.require_a4 && 'A4 纸张', rules.required_texts.length && '必含 ' + rules.required_texts.join('、')].filter(Boolean).join(' · ') || '未设置额外格式要求，仅核对题名'
}

function template() {
  api.save(new Blob(['\uFEFF学号,中文题名,英文题名,文件名\r\n2026001,示例题名,Sample Title,2026001.pdf\r\n'],
    { type: 'text/csv;charset=utf-8' }), '学生信息模板.csv')
}

function pick(event: Event) {
  return (event.target as HTMLInputElement).files?.[0]
}

function clearForm() {
  key = ''
  file.value = roster.value = undefined
  title.value = english.value = number.value = ''
  fileKey.value++
}

function switchMode(value: boolean) {
  if (value !== batch.value) {
    clearForm()
    batch.value = value
    error.value = ''
  }
}

async function task(name: string, action: (signal: AbortSignal) => Promise<void>) {
  if (pending.value) return
  const { signal } = controller
  pending.value = name
  error.value = ''
  try {
    await action(signal)
  } catch (e) {
    if (signal.aborted) return
    const message = isAxiosError(e) && e.response?.data?.message
    error.value = apiErrorCode(e) === 'VERSION_CONFLICT' ? '检测规则已更新，请刷新规则并确认后重试'
      : message || (name === 'Word' ? '无法生成批注，请重新选择与本次检测一致的原始 DOCX 或 ZIP'
        : name === '提交' ? '未确认检测结果，可刷新记录核对或直接重试' : name + '失败，请重试')
  } finally {
    if (!signal.aborted) pending.value = ''
  }
}

function refreshRules() {
  return task('加载规则', async signal => {
    const response = await api.rules(signal)
    if (!signal.aborted) config.value = response
  })
}

function history(start = 0) {
  return task('加载记录', async signal => {
    const page = await api.history(start, signal)
    if (signal.aborted) return
    result.value = undefined
    source = undefined
    offset.value = start
    records.value = page.items
    total.value = page.total
  })
}

async function open(run: api.FormatRun, original?: File) {
  result.value = run
  onlyFailed.value = false
  source = original
  sourceIndex = undefined
  await nextTick()
  heading.value?.focus()
}

function show(id: string) {
  return task('打开记录', async signal => {
    const record = await api.run(id, signal)
    if (!signal.aborted) await open(record)
  })
}

function submit() {
  if (!config.value || !file.value || (batch.value && !roster.value)) return
  const payload = new FormData()
  const original = file.value
  payload.append('code', config.value.code)
  payload.append('file', original)
  if (batch.value && roster.value) payload.append('roster', roster.value)
  else {
    payload.append('title', title.value.trim())
    payload.append('english_title', english.value.trim())
    if (school.value) payload.append('student_no', number.value.trim())
  }
  key ||= crypto.randomUUID()
  return task('提交', async signal => {
    const record = await api.submit(payload, key, signal)
    if (signal.aborted) return
    clearForm()
    offset.value = 0
    await open(record, record.items.some(i => !i.error && i.filename.toLowerCase().endsWith('.docx')) ? original : undefined)
  })
}

function recheck(item: api.FormatItem) {
  clearForm()
  batch.value = false
  number.value = item.student_no
  title.value = item.title
  english.value = item.english_title
  error.value = ''
  nextTick(() => form.value?.querySelector<HTMLInputElement>('input[type=file]')?.focus())
}

function download(index: number, original?: File) {
  const run = result.value
  if (!run) return
  return task(original ? 'Word' : 'PDF', signal => api.download(run.id, index, signal, original))
}

function annotate(index: number) {
  if (source) return download(index, source)
  sourceIndex = index
  sourcePicker.value?.click()
}

function supplied(event: Event) {
  const selected = pick(event)
  if (selected && sourceIndex !== undefined) void download(sourceIndex, selected)
  sourceIndex = undefined
  ;(event.target as HTMLInputElement).value = ''
}

function load() {
  controller.abort()
  controller = new AbortController()
  clearForm()
  pending.value = error.value = ''
  config.value = result.value = source = undefined
  total.value = offset.value = 0
  records.value = []
  batch.value = school.value
  return task('加载', async signal => {
    const [settings, page] = await Promise.all([api.rules(signal), api.history(0, signal)])
    if (signal.aborted) return
    config.value = settings
    total.value = page.total
    records.value = page.items
  })
}

watch([file, roster, title, english, number, () => config.value?.code], () => { key = '' }, { flush: 'sync' })
watch(() => auth.sessionVersion, load, { immediate: true })
onBeforeUnmount(() => { controller.abort() })
</script>

<template>
  <PortalLayout :menu-items="portalMenus(school ? 'school_reviewer' : 'student', false)"
    :active-path="school ? '/school/format-checks' : '/student/format-checks'"
    :context-label="school ? '学校管理 · 格式检测' : '学生端'">
    <section class="checks">
      <header class="work-tools">
        <h1>格式检测</h1>
        <span v-if="config" class="code">检测码 <code>{{ config.code }}</code></span>
        <button v-if="config" :disabled="!!pending" @click="refreshRules"><Refresh />刷新规则</button>
        <RouterLink v-if="school" to="/school/sensitive-terms" class="work-link">设置规则</RouterLink>
      </header>
      <div v-if="!config" class="work-empty">
        <span v-if="pending" role="status">正在加载…</span>
        <button v-else @click="load">重新加载</button>
      </div>
      <template v-else>
        <div v-if="school" class="work-tabs" role="group" aria-label="检测方式">
          <button :disabled="!!pending" :aria-pressed="batch" @click="switchMode(true)">批量检测</button>
          <button :disabled="!!pending" :aria-pressed="!batch" @click="switchMode(false)">单篇检测</button>
        </div>
        <div class="panel">
        <p class="rules"><strong>本校要求</strong>{{ describe(config.rules) }}</p>
        <form ref="form" @submit.prevent="submit">
          <fieldset :key="fileKey" :disabled="!!pending">
            <template v-if="!batch">
              <label v-if="school" class="number">学号（选填）<input v-model="number" maxlength="64"></label>
              <label>中文题名<input v-model="title" required maxlength="300" placeholder="论文中文题名"></label>
              <label>英文题名（选填）<input v-model="english" maxlength="500" placeholder="论文英文题名"></label>
            </template>
            <label class="upload">{{ batch ? '论文压缩包' : '论文文件' }}
              <span><FolderOpened />{{ file?.name || (batch ? '选择 ZIP 文件' : '选择 PDF 或 DOCX') }}</span>
              <input type="file" required :aria-label="batch ? '论文压缩包' : '论文文件'" :accept="batch ? '.zip' : '.pdf,.docx'" @change="file = pick($event)">
            </label>
            <label v-if="batch" class="upload">学生信息表
              <span><FolderOpened />{{ roster?.name || '选择 CSV 文件' }}</span>
              <input type="file" required aria-label="学生信息表" accept=".csv" @change="roster = pick($event)">
            </label>
            <button type="submit" class="primary" :disabled="!file || (batch ? !roster : !title.trim())">{{ pending === '提交' ? '正在检测…' : '开始检测' }}</button>
          </fieldset>
          <div class="hint">
            <template v-if="batch">
              <button type="button" @click="template"><Download />下载学生信息模板</button>
              <span>每批最多 20 篇 PDF 或 DOCX，放在 ZIP 根目录，文件名与 CSV 一致。压缩包上限 50 MB</span>
            </template>
            <span v-else>单篇上限 50 MB。预检不会提交或替换论文，DOCX 页数请用定稿 PDF 核对</span>
          </div>
        </form>
        </div>
      </template>
      <p v-if="error" class="message fail" role="alert">{{ error }}</p>
      <p v-if="pending && config" class="message" role="status">{{ pending === '提交' ? '正在逐篇检测，请不要关闭页面' : '正在处理…' }}</p>
      <template v-if="config && result">
        <div class="work-tools section-title">
          <h2 ref="heading" tabindex="-1">{{ result.batch ? (batch ? '批量' : '原批次') : '单篇' }}检测结果</h2>
          <span>{{ time.format(new Date(result.created_at)) }}</span>
          <button :disabled="!!pending" @click="history()">全部记录</button>
        </div>
        <div v-if="result.batch" class="summary">
          <b>共 {{ result.total }} 篇</b><span class="pass">未发现问题 {{ result.total - result.failed - result.flagged }}</span>
          <span class="warn">需核对 {{ result.flagged }}</span>
          <label v-if="result.failed"><input v-model="onlyFailed" type="checkbox">只看失败 {{ result.failed }}</label>
        </div>
        <p v-if="result.code !== config.code" class="hint">历史检测码 {{ result.code }} · {{ describe(result.rules) }}</p>
        <table aria-label="检测结果">
          <thead><tr><th>论文{{ school ? ' / 学号' : '' }}</th><th>状态</th><th>检测提示</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="{item,i} in rows" :key="i">
              <td class="paper"><strong>{{ item.title }}</strong><small v-if="item.english_title">{{ item.english_title }}</small><small>{{ item.student_no }} {{ item.filename }}</small></td>
              <td><span class="tag" :class="{ warn: item.issues.length, fail: item.error }">{{ item.error ? '检测失败' : item.issues.length ? '需核对' : '未发现问题' }}</span></td>
              <td>
                <span v-if="item.error">{{ item.error }}</span>
                <ul v-else-if="item.issues.length">
                  <li v-for="(issue,j) in item.issues" :key="j">{{ issue.message }}<span v-if="issue.pages?.length">（第 {{ issue.pages.join('、') }} 页）</span></li>
                </ul>
                <span v-else>{{ item.page_count ? item.page_count + ' 页' : '已核对正文' }}</span>
              </td>
              <td><div class="work-actions">
                <template v-if="!item.error">
                  <button :disabled="!!pending" @click="download(i)"><Download />PDF 报告</button>
                  <button v-if="item.filename.toLowerCase().endsWith('.docx')" :disabled="!!pending" @click="annotate(i)"><Download />Word 批注</button>
                </template>
                <button :disabled="!!pending" @click="recheck(item)">单篇重检</button>
              </div></td>
            </tr>
          </tbody>
        </table>
        <input ref="sourcePicker" type="file" hidden accept=".docx,.zip" @change="supplied">
        <p v-if="rows?.some(({ item }) => !item.error && item.filename.toLowerCase().endsWith('.docx'))" class="hint">
          普通 DOCX 在原稿副本中添加批注。含外部资源或不支持的结构时生成纯文字副本。{{ !source ? '请选择当次 DOCX 原件或原 ZIP 生成批注。' : '' }}
        </p>
      </template>
      <template v-else-if="config">
        <div class="work-tools section-title">
          <h2>检测记录 <small>{{ total }} 次</small></h2>
          <button :disabled="!!pending" @click="history()"><Refresh />刷新记录</button>
        </div>
        <table aria-label="检测记录">
          <thead><tr><th>论文</th><th>检测时间（北京）</th><th>结果</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="r in records" :key="r.id">
              <td class="paper"><strong>{{ r.title }}{{ r.batch ? ' 等 ' + r.total + ' 篇' : '' }}</strong><small>{{ r.batch ? '批量' : '单篇' }} · {{ r.code }}</small></td>
              <td>{{ time.format(new Date(r.created_at)) }}</td>
              <td>
                <span v-if="r.failed" class="tag fail">失败 {{ r.failed }}</span>
                <span v-if="r.flagged" class="tag warn">需核对{{ r.batch ? ' ' + r.flagged : '' }}</span>
                <span v-if="!r.flagged && !r.failed" class="tag">未发现问题</span>
              </td>
              <td><div class="work-actions"><button :disabled="!!pending" @click="show(r.id)">查看结果</button></div></td>
            </tr>
          </tbody>
        </table>
        <p v-if="!records.length" class="work-empty">暂无检测记录，完成预检后可在此查看报告</p>
        <div v-if="total > 10" class="work-tools pages">
          <button :disabled="!!pending || !offset" @click="history(offset - 10)">上一页</button>
          {{ offset + 1 }}–{{ offset + records.length }} / {{ total }}
          <button :disabled="!!pending || offset + 10 >= total" @click="history(offset + 10)">下一页</button>
        </div>
      </template>
    </section>
  </PortalLayout>
</template>

<style scoped>
.checks { color:var(--color-text-body); font-size:.875rem; font-variant-numeric:tabular-nums; }
.checks > header { margin-bottom:1rem; }
.checks > header h1 { margin-right:.25rem; }
.code { margin-right:auto; color:var(--color-text-secondary); font-size:.8125rem; overflow-wrap:anywhere; }
.code code { margin-left:.25rem; padding:.0625rem .5rem; border:1px solid var(--color-status-neutral-border); border-radius:var(--radius-xs); background:var(--color-status-neutral-bg); color:var(--color-status-neutral-fg); font-family:var(--font-data); font-size:.8125rem; }
header button, .section-title button, .hint button, .work-actions button { display:inline-flex; align-items:center; gap:.375rem; }
svg { flex:none; width:1rem; height:1rem; }

/* 提交区：要求、文件与主操作在同一块 */
.work-tabs { margin-bottom:1rem; }
.panel { padding:1rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); }
.rules { display:flex; gap:.75rem; margin-bottom:1rem; padding-bottom:.875rem; border-bottom:1px solid var(--color-border-subtle); line-height:1.6; overflow-wrap:anywhere; }
.rules strong { flex:none; color:var(--color-text-strong); font-weight:600; }
fieldset { display:flex; align-items:end; gap:1rem; min-width:0; border:0; }
fieldset label { position:relative; display:grid; flex:1; grid-template-columns:minmax(0,1fr); gap:.375rem; min-width:0; font-weight:550; }
.number { max-width:9rem; }
.upload { cursor:pointer; }
fieldset input:not([type=file]), .upload span, .primary { min-width:0; height:2.625rem; padding:0 .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); color:var(--color-text-primary); font-weight:400; transition:border-color var(--duration-fast),background-color var(--duration-fast); }
fieldset input::placeholder { color:var(--color-text-tertiary); opacity:1; }
fieldset input:not([type=file]):hover:enabled, .upload:hover span { border-color:var(--color-border-hover); }
fieldset input:not([type=file]):focus-visible { border-color:var(--color-focus); outline-offset:0; }
.upload span { display:block; overflow:hidden; line-height:2.5rem; text-overflow:ellipsis; white-space:nowrap; color:var(--color-primary); }
.upload:hover span { background:var(--color-surface-hover); }
.upload svg { display:inline; margin-right:.5rem; vertical-align:-.18em; }
.upload input { position:absolute; inset:auto 0 0; width:100%; height:2.625rem; opacity:0; cursor:pointer; }
.upload:focus-within span { border-color:var(--color-focus); outline:2px solid var(--color-focus); }
.primary { flex:none; padding:0 1.5rem; border-color:var(--color-primary); background:var(--color-primary); color:var(--color-text-inverse); font-weight:550; cursor:pointer; }
.primary:enabled:hover { border-color:var(--color-primary-hover); background:var(--color-primary-hover); }
.primary:enabled:active { border-color:var(--color-primary-active); background:var(--color-primary-active); }
.primary:disabled { opacity:.55; cursor:default; }
.hint { display:flex; align-items:center; flex-wrap:wrap; gap:.25rem 1.25rem; margin-top:.75rem; color:var(--color-text-secondary); font-size:.8125rem; line-height:1.6; }
.hint button { min-height:2rem; color:var(--color-primary); font-size:.875rem; font-weight:550; cursor:pointer; }
.hint button:hover { text-decoration:underline; text-underline-offset:.2em; }
.message { margin-top:.75rem; padding:.625rem 1rem; border:1px solid var(--color-status-info-border); border-radius:var(--radius-sm); background:var(--color-status-info-bg); color:var(--color-status-info-fg); line-height:1.6; }
.message.fail { border-color:var(--color-status-danger-border); background:var(--color-status-danger-bg); color:var(--color-status-danger-fg); }

/* 结果与记录 */
.section-title { margin:1.5rem 0 .75rem; }
.section-title > span { color:var(--color-text-secondary); font-size:.8125rem; }
h2 { margin-right:auto; color:var(--color-text-strong); font-size:1.125rem; font-weight:600; }
h2 small { margin-left:.25rem; color:var(--color-text-secondary); font-size:.8125rem; font-weight:400; }
.summary { display:flex; align-items:center; flex-wrap:wrap; gap:.375rem 1.25rem; margin-bottom:.75rem; }
.summary b { color:var(--color-text-strong); font-weight:600; }
.summary .pass { color:var(--color-success); }
.summary .warn { color:var(--color-warning); }
.summary label { display:flex; align-items:center; gap:.375rem; min-height:2rem; color:var(--color-danger); cursor:pointer; }
.summary input { width:1rem; height:1rem; accent-color:var(--color-primary); }
:is(.section-title,.summary) + .hint { margin:0 0 .75rem; }
table { width:100%; border-collapse:separate; border-spacing:0; overflow:hidden; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); table-layout:fixed; text-align:left; }
td, th { padding:.75rem; border-bottom:1px solid var(--color-border-subtle); line-height:1.5; overflow-wrap:anywhere; }
th { padding-block:.625rem; border-bottom-color:var(--color-border); background:var(--color-surface-header); color:var(--color-text-secondary); font-size:.8125rem; font-weight:500; }
tbody tr:last-child td { border-bottom:0; }
tbody tr { transition:background-color var(--duration-fast); }
tbody tr:hover { background:var(--color-surface-hover); }
:is(td,th):first-child { padding-left:1rem; }
:is(td,th):last-child { padding-right:1rem; text-align:right; }
th:first-child { width:31%; }
th:nth-child(2) { width:21%; }
th:last-child { width:21%; }
table[aria-label="检测结果"] th:nth-child(2) { width:8rem; }
td strong { color:var(--color-text-strong); font-weight:600; }
td small { display:block; margin-top:.125rem; color:var(--color-text-secondary); font-size:.8125rem; }
td ul { margin:0; padding:0; list-style:none; }
td li + li { margin-top:.25rem; }
.tag { display:inline-block; margin-right:.375rem; padding:.0625rem .5rem; border:1px solid var(--color-status-success-border); border-radius:var(--radius-xs); background:var(--color-status-success-bg); color:var(--color-status-success-fg); font-size:.75rem; font-weight:550; line-height:1.25rem; white-space:nowrap; }
.tag.warn { border-color:var(--color-status-warning-border); background:var(--color-status-warning-bg); color:var(--color-status-warning-fg); }
.tag.fail { border-color:var(--color-status-danger-border); background:var(--color-status-danger-bg); color:var(--color-status-danger-fg); }
.work-actions { gap:.25rem .875rem; }
.work-actions button { white-space:nowrap; }
.work-actions svg { width:.875rem; height:.875rem; }
.work-actions button:disabled { text-decoration:none; }
table + .work-empty { border:1px solid var(--color-border); border-top:0; border-radius:0 0 var(--radius-md) var(--radius-md); background:var(--color-bg); }
table:has(+ .work-empty) { border-radius:var(--radius-md) var(--radius-md) 0 0; }
.pages { margin-top:1rem; justify-content:flex-end; }

@media(max-width:1040px) {
  fieldset { flex-wrap:wrap; }
  fieldset label { flex:1 0 38%; }
  .number { max-width:none; }
  th:last-child { width:8.5rem; }
}
@media(max-width:740px) {
  .checks > header h1 { flex-basis:100%; }
  .code { flex:1 0 100%; }
  .work-tabs { margin-bottom:.75rem; }
  fieldset { display:grid; grid-template-columns:minmax(0,1fr); gap:.75rem; }
  .primary { width:100%; }
  .rules { flex-direction:column; gap:.125rem; }
  .section-title { margin-top:1.25rem; }
  table,tbody { display:block; }
  thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
  tr { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:.25rem .75rem; padding:.75rem 1rem; }
  tr + tr { border-top:1px solid var(--color-border); }
  td, td:is(:first-child,:last-child) { grid-column:1/-1; padding:0; border:0; text-align:left; }
  td.paper { grid-area:1/1; }
  td:has(> .tag) { grid-area:1/2; justify-self:end; text-align:right; }
  .tag { margin:0 0 .25rem .25rem; }
  .work-actions button { min-height:2.5rem; }
}
</style>
