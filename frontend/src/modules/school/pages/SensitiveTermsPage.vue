<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { getSensitiveTerms, saveSensitiveTerms, type SensitiveTerm, type SensitiveTerms, type FormatRules } from '@/api/sensitiveChecks'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'
const auth = useAuthStore()
const formatCode = ref('')
const terms = ref<SensitiveTerm[]>([]), version = ref(0), loaded = ref(false), busy = ref(false), error = ref(''), notice = ref('')
const saved = ref(''), query = ref(''), severity = ref('')
function formatDraft(rules?: FormatRules) {
  return {
    min: String(rules?.min_pages ?? ''), max: String(rules?.max_pages ?? ''),
    a4: rules?.require_a4 ?? false, texts: rules?.required_texts.join('\n') ?? '',
  }
}
const format = ref(formatDraft())
const savedFormat = ref('')
const validateFormat = ref(false)
const formatSection = ref<HTMLDetailsElement>()
const formatDirty = computed(() => JSON.stringify(format.value) !== savedFormat.value)
const dirty = computed(() => loaded.value && (formatDirty.value || JSON.stringify(terms.value) !== saved.value))
const requiredTexts = computed(() => format.value.texts.split('\n').map(t => t.trim()).filter(Boolean))
const formatSummary = computed(() => {
  if (formatError.value) return '请核对输入'
  const { min, max, a4 } = format.value
  const range = min && max ? min+'–'+max+' 页' : min ? '至少 '+min+' 页' : max ? '最多 '+max+' 页' : ''
  return [range, a4 && 'A4', requiredTexts.value.length && '必含文字 '+requiredTexts.value.length+' 项'].filter(Boolean).join(' · ') || '未设置'
})
const formatError = computed(() => {
  const { min, max } = format.value
  for (const [field, value] of [['min', min], ['max', max]] as const) {
    if (value && (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 1000))
      return {field, message:'页数请填写 1–1000 的整数，或留空'}
  }
  if (min && max && Number(min) > Number(max)) return {field:'max', message:'最多页数不能小于最少页数'}
  if (requiredTexts.value.length > 10) return {field:'texts', message:'必含文字最多 10 项'}
  const keys = new Set<string>()
  for (const text of requiredTexts.value) {
    const key = text.normalize('NFKC').replace(/[\s\p{Cf}]/gu, '').toLowerCase()
    if (!key || [...text].length < 2 || [...text].length > 40 || /[\p{Cc}\p{Cs}]/u.test(text))
      return {field:'texts', message:'每项必含文字需有 2–40 个字符，不能含控制字符'}
    if (keys.has(key)) return {field:'texts', message:'必含文字不能重复，匹配时忽略空格和大小写'}
    keys.add(key)
  }
})
const list = ref<HTMLElement>()
let generation = 0
// Keep matches stable while editing a term, even when its new text no longer matches.
const matches = ref<Set<SensitiveTerm> | null>(null)
function filterTerms() {
  const needle = query.value.trim().toLowerCase()
  matches.value = !needle && !severity.value ? null : new Set(terms.value.filter(t =>
    (!severity.value || t.severity === severity.value) && [t.text, t.description].some(s => s.toLowerCase().includes(needle))))
}
watch([query, severity], filterTerms)
const rows = computed(() => terms.value.map((term,index) => ({term,index})).filter(({term}) => !matches.value || matches.value.has(term)))
function resetFilters() {
  query.value = severity.value = ''
}
function accept(result: SensitiveTerms) {
  formatCode.value = result.format_code ?? ''
  terms.value = result.terms.map(t => ({...t}))
  saved.value = JSON.stringify(terms.value)
  format.value = formatDraft(result.format_rules)
  validateFormat.value = false
  savedFormat.value = JSON.stringify(format.value)
  version.value = result.version
  loaded.value = true
  filterTerms()
}
async function addTerm() {
  resetFilters()
  terms.value.push({text:'',severity:'WARN',description:''})
  await nextTick()
  list.value?.querySelector<HTMLInputElement>('.term-row:last-child [data-term-text]')?.focus()
}
function canDiscard() {
  return !dirty.value || window.confirm('检测规则有未保存的修改，确定放弃吗？')
}
const removeGuard = useRouter().beforeEach(() => canDiscard())
function beforeUnload(event: BeforeUnloadEvent) {
  if (dirty.value) { event.preventDefault(); event.returnValue = true }
}
window.addEventListener('beforeunload', beforeUnload)
watch(dirty, changed => { if (changed) notice.value = '' })
async function load() {
  if (!canDiscard()) return
  const request = ++generation
  busy.value = true; error.value = ''; notice.value = ''
  try {
    const result = await getSensitiveTerms()
    if (request !== generation) return
    accept(result)
  } catch(e) { if(request === generation) error.value = e instanceof Error ? e.message : '加载失败，请重试' }
  finally { if(request === generation) busy.value = false }
}
async function save() {
  if(busy.value || !loaded.value) return
  error.value = ''; notice.value = ''
  if (formatError.value) {
    const section = formatSection.value!
    section.open = true
    validateFormat.value = true
    await nextTick()
    section.querySelector<HTMLElement>('[aria-invalid=true]')?.focus()
    return
  }
  const values = terms.value.map(t => ({...t,text:t.text.trim()}))
  if(values.length > 200 || values.some(t => [...t.text].length < 2 || [...t.text].length > 64 || /[\u0000-\u001f]/.test(t.text))) { resetFilters(); error.value = '最多 200 词 每词需要 2–64 个字符 不允许空白或控制字符'; return }
  if(new Set(values.map(t=>t.text)).size !== values.length) { resetFilters(); error.value = '词条不能重复'; return }
  const request = ++generation
  busy.value = true
  try {
    const {min, max, a4} = format.value
    const result = await saveSensitiveTerms({expected_version:version.value,terms:values,
      ...(formatDirty.value ? {format_rules:{
        min_pages:min ? Number(min) : null, max_pages:max ? Number(max) : null,
        require_a4:a4, required_texts:requiredTexts.value,
      }} : {}),
    })
    if(request !== generation) return
    accept(result)
    notice.value = '检测规则已保存，待核验论文需要重新检测'
  } catch(e) { if(request === generation) error.value = e instanceof Error ? e.message : '保存失败 当前编辑内容已保留 请重试或重新加载' }
  finally { if(request === generation) busy.value = false }
}
watch(() => [auth.user?.id,auth.user?.tenantId,auth.sessionVersion], () => {
  generation++; terms.value=[]; loaded.value=false; error.value=notice.value=saved.value=''
  format.value=formatDraft(); savedFormat.value=''
  resetFilters()
  matches.value=null
  if(auth.user?.role === 'school_reviewer') void load()
})
onBeforeUnmount(() => {
  generation++
  removeGuard()
  window.removeEventListener('beforeunload', beforeUnload)
})
void load()
</script>
<template>
<PortalLayout :menu-items="portalMenus('school_reviewer',false)" active-path="/school/sensitive-terms" context-label="学校管理 · 材料检测" :user-name="auth.user?.displayName ?? ''">
  <section class="terms-page">
    <header class="work-tools">
      <h1>本校材料检测规则</h1>
      <button data-reload-terms :disabled="busy" @click="load">重新加载</button>
      <button v-if="loaded" class="primary" data-save-terms :disabled="busy || !dirty" @click="save">保存检测规则</button>
    </header>
    <div v-if="loaded" class="rule-meta">
      <span v-if="!dirty && formatCode">检测码 <code>{{ formatCode }}</code></span>
      <span>版本 {{version}}</span>
      <span v-if="dirty" class="work-badge attention">未保存</span>
      <span v-if="dirty">保存后显示当前检测码</span>
      <RouterLink v-else to="/school/format-checks">前往格式检测</RouterLink>
    </div>
    <p v-if="busy" class="work-note" role="status">正在处理…</p>
    <p v-if="error" class="work-note danger" role="alert">{{error}}</p>
    <p v-if="notice" class="work-note success" role="status">{{notice}}</p>
    <template v-if="loaded">
      <details ref="formatSection" class="format-section">
        <summary data-format-summary>论文格式要求 <span>{{ formatSummary }}</span></summary>
        <fieldset :disabled="busy" aria-label="论文格式要求" :aria-describedby="validateFormat && formatError ? 'format-error' : undefined">
          <div class="format-options">
            <label>最少页数<input v-model.trim="format.min" inputmode="numeric" data-format-min
              placeholder="不限" :aria-invalid="validateFormat && formatError?.field === 'min'" /></label>
            <label>最多页数<input v-model.trim="format.max" inputmode="numeric" data-format-max
              placeholder="不限" :aria-invalid="validateFormat && formatError?.field === 'max'" /></label>
            <label class="a4"><input v-model="format.a4" type="checkbox" data-format-a4 />要求 A4 纸张</label>
          </div>
          <label class="texts">必含文字 <span>每行一项，最多 10 项</span>
            <textarea v-model="format.texts" data-format-texts rows="2" :aria-invalid="validateFormat && formatError?.field === 'texts'"
              aria-label="必含文字" aria-describedby="format-visibility" placeholder="中文摘要&#10;参考文献" />
            <small id="format-visibility">学生可在报告中查看这些文字，请勿填写内部敏感词</small>
          </label>
          <p v-if="validateFormat && formatError" role="alert" id="format-error">{{ formatError.message }}</p>
          <div class="format-note work-actions">
            <p>用于独立预检和匿名 PDF 检测。页数以 PDF 为准，格式提示不影响匿名结论。</p>
            <button type="button" data-clear-format :disabled="!format.min && !format.max && !format.a4 && !format.texts" @click="format = formatDraft()">清空格式要求</button>
          </div>
        </fieldset>
      </details>
      <div class="work-filters work-tools">
        <h2>敏感词表 <span>{{terms.length}} / 200</span></h2>
        <input v-model="query" type="search" placeholder="搜索词条或说明" aria-label="搜索词条或说明" />
        <select v-model="severity" data-filter-severity aria-label="筛选处理级别">
          <option value="">全部级别</option><option value="WARN">待核查</option><option value="BLOCK">阻断</option>
        </select>
        <span v-if="matches">显示 {{rows.length}} 条，保存全部 {{terms.length}} 条</span>
        <button v-if="matches" @click="resetFilters">清除筛选</button>
        <details><summary>词条说明</summary>
          <p>没有内置官方敏感词库。每词 2–64 个字符，按字面匹配，不支持正则表达式。姓名与学号检测始终保留。</p>
          <p>待核查项可由学校填写理由后确认。阻断项需修改材料后重新检测。学生可查看命中词和说明。</p>
        </details>
        <button data-add-term :disabled="busy || terms.length >= 200" @click="addTerm">添加词条</button>
      </div>
      <fieldset ref="list" :disabled="busy" aria-label="本校词条">
        <div class="work-columns"><span>词条</span><span>处理级别</span><span>说明</span><span>操作</span></div>
        <div v-for="{term,index} in rows" :key="index" class="work-row term-row">
          <input v-model="term.text" placeholder="2–64 个字符" data-term-text :aria-label="`词条 ${index+1}`" />
          <select v-model="term.severity" :aria-label="`词条 ${index+1} 处理级别`">
            <option value="WARN">待核查</option><option value="BLOCK">阻断</option>
          </select>
          <input v-model="term.description" maxlength="255" placeholder="说明（命中后学生可见）" :aria-label="`词条 ${index+1} 说明`" />
          <div class="work-actions"><button class="caution" :aria-label="`删除词条 ${index+1}`" @click="terms.splice(index,1)">删除</button></div>
        </div>
      </fieldset>
      <p v-if="!terms.length" class="work-empty">尚未设置本校附加词条，身份信息检测仍然生效</p>
      <p v-else-if="!rows.length" class="work-empty">没有匹配的词条</p>
    </template>
  </section>
</PortalLayout>
</template>
<style scoped>
.terms-page { --columns:1fr 8rem 1.5fr 3rem; display:grid; grid-template-columns:minmax(0,1fr); gap:1rem; color:var(--color-text-body); font-size:.875rem; font-variant-numeric:tabular-nums; }
fieldset { min-width:0; }
summary, .rule-meta a, .work-filters button:not([data-add-term]) { color:var(--color-primary); cursor:pointer; }
:is(summary,.rule-meta a,.work-filters button:not([data-add-term])):hover { color:var(--color-primary-active); }

/* 当前规则：检测码供学生和批量预检核对 */
.rule-meta { display:flex; align-items:center; flex-wrap:wrap; gap:.375rem 1.25rem; padding:.625rem 1rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-surface-header); color:var(--color-text-secondary); font-size:.8125rem; }
.rule-meta code { margin-left:.375rem; padding:.125rem .5rem; border:1px solid var(--color-status-primary-border); border-radius:var(--radius-xs); background:var(--color-status-primary-bg); color:var(--color-status-primary-fg); font-family:var(--font-data); font-size:.8125rem; font-weight:600; white-space:nowrap; user-select:all; }
.rule-meta .work-badge { align-self:center; }
.rule-meta a { margin-left:auto; font-weight:550; }
.rule-meta a:hover { text-decoration:underline; text-underline-offset:.25em; }

/* 格式要求 */
.format-section { padding-inline:1rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); }
.format-section summary, h2 { font-size:1rem; font-weight:600; }
h2 { color:var(--color-text-strong); }
.format-section summary { padding-block:.75rem; }
:is(.format-section,h2) span { margin-left:.5rem; color:var(--color-text-secondary); font-size:.8125rem; font-weight:400; }
.format-section small { display:block; margin-top:.25rem; color:var(--color-text-secondary); font-size:.8125rem; font-weight:400; }
.format-section fieldset { display:grid; grid-template-columns:minmax(17rem,1fr) minmax(16rem,1.4fr); gap:.75rem 1.75rem; padding-block:.875rem .625rem; border-top:1px solid var(--color-border-subtle); }
.format-section label { color:var(--color-text-primary); font-size:.8125rem; font-weight:550; }
.format-options { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); align-content:start; gap:.625rem .875rem; }
.format-options input:not([type=checkbox]), .texts textarea { display:block; margin-top:.375rem; }
.a4 { display:flex; align-items:center; gap:.5rem; min-height:2rem; cursor:pointer; }
.a4 input { width:1rem; height:1rem; accent-color:var(--color-primary); }
.a4, .format-note, #format-error { grid-column:1/-1; }
.format-note { justify-content:space-between; color:var(--color-text-secondary); font-size:.8125rem; }
#format-error { color:var(--color-danger); }

/* 词条 */
:is(.term-row,.format-section) :is(input:not([type=checkbox]),select,textarea) { width:100%; min-width:0; min-height:var(--control-height); padding:.375rem .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); font-size:.875rem; font-weight:400; transition:border-color var(--duration-fast); }
:is(.term-row,.format-section) :is(input,select,textarea):enabled:hover { border-color:var(--color-border-hover); }
:is(.term-row,.format-section) :is(input:not([type=checkbox]),select,textarea):focus-visible { border-color:var(--color-focus); outline-offset:0; }
:is(.term-row,.format-section) ::placeholder { color:var(--color-text-tertiary); opacity:1; }
.format-section textarea { line-height:1.6; resize:vertical; }
.format-section :is(input,textarea)[aria-invalid=true] { border-color:var(--color-danger); }
.work-filters { margin-top:.5rem; }
.work-filters details:not([open]) { margin-left:auto; }
.work-filters details[open] { order:3; flex-basis:100%; color:var(--color-text-secondary); font-size:.8125rem; line-height:1.8; }
.term-row { padding-block:.625rem; }
.term-row:hover { background:none; }

@media(max-width:900px) {
  .format-section fieldset { grid-template-columns:minmax(0,1fr); }
  .format-section { padding-inline:.75rem; }
  .format-section summary span { display:block; margin:.125rem 0 0 1rem; }
  .term-row { grid-template-columns:minmax(0,1fr) 6.5rem; padding-inline:0; }
  .terms-page .term-row > select, .terms-page .term-row > .work-actions { grid-column:2; }
  .terms-page .term-row > input { grid-column:1; }
  .term-row .work-actions { justify-content:flex-end; }
}
@media(max-width:640px) {
  .rule-meta { padding-inline:.75rem; }
  .rule-meta a { margin-left:0; }
  .work-filters h2 { margin-right:auto; }
  .work-filters [data-filter-severity] { order:3; }
  .work-filters input[type=search] { flex:1 1 10rem; min-width:0; }
  .work-filters > span, .work-filters button:not([data-add-term]) { order:4; }
}
</style>
