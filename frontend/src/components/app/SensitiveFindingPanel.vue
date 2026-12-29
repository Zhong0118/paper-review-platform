<script setup lang="ts">
import { computed, h, nextTick, ref, watch } from 'vue'
import type { ThesisDetail } from '@/api/theses'
import type { SensitiveFinding } from '@/api/sensitiveChecks'
import ManuscriptControls from './ManuscriptControls.vue'
import ManuscriptPage from './ManuscriptPage.vue'
import { useAuthStore } from '@/stores/auth'
const props = defineProps<{detail: ThesisDetail; busy?: boolean; disabled?: boolean; invalidated?: boolean; school?: boolean; externalReader?: boolean; allowRedact?: boolean}>()
const emit = defineEmits<{check: []; locate: [page: number, term: string]; unavailable: []; redact: [indexes: number[]]}>()
const auth = useAuthStore()
const report = computed(() => props.detail.anonymization)
const original = computed(() => props.school ? props.detail.current_version?.files.find(f => f.purpose === 'original') : undefined)
const source = computed(() => report.value.source_metadata)
const format = computed(() => source.value?.format_check)
const requirements = computed(() => {
  if (!format.value) return []
  const {min_pages:min, max_pages:max, require_a4, required_texts} = format.value.rules
  const range = min && max ? min+'–'+max+' 页' : min ? '至少 '+min+' 页' : max ? '最多 '+max+' 页' : ''
  return [range, require_a4 && 'A4 纸张', required_texts.length && '必含文字「'+required_texts.join('」「')+'」'].filter(Boolean)
})
const file = computed(() => props.detail.current_version?.files.find(f => f.purpose === 'anonymous'))
const stale = computed(() => props.invalidated || report.value.stale || !source.value ||
  source.value.file_id !== file.value?.file_id || source.value.thesis_version_id !== props.detail.current_version?.id)
const conclusion = computed(() => ({PASS:'未发现阻断项',FAIL:'发现阻断项',REVIEW_REQUIRED:'需要人工核验'}[report.value.auto_conclusion ?? ''] ?? '尚未检测'))
const canRedact = computed(() => props.allowRedact && !props.school && !props.externalReader &&
  props.detail.stage === 'DRAFT' && props.detail.current_version?.is_editable && !stale.value)
const selection = ref<number[]>([])
const eligible = computed(() => {
  const indexes = new Set<number>()
  if (!canRedact.value || !source.value || file.value?.requires_reupload_for_transform) return indexes
  const uncertain = new Set(source.value.uncertain_pages)
  for (const [index, finding] of report.value.findings.entries()) {
    const n = finding.page_number
    if (finding.source === 'body' && (finding.kind === 'IDENTITY' || finding.kind === 'SCHOOL_TERM') &&
        n && n > 0 && n <= source.value.page_count && !uncertain.has(n) && finding.matched_text) {
      indexes.add(index)
    }
  }
  return indexes
})
interface FindingRow { finding: SensitiveFinding; index: number; hit: number }
const groups = computed(() => {
  const result = new Map<string, {label:string; page:number|null; findings:FindingRow[]}>()
  if (stale.value) return []
  const names: Record<string,string> = {filename:'文件名', metadata:'文件元数据', thesis_metadata:'登记信息', title:'标题文字核对'}
  for (const [index, finding] of report.value.findings.entries()) {
    if (finding.kind === 'TITLE_NOT_FOUND') continue
    const page = finding.page_number ?? null
    const key = page === null ? finding.source ?? finding.location : `page-${page}`
    if (!result.has(key)) result.set(key,{label: page === null ? names[key] ?? '其他来源' : `PDF 物理页 ${page}`,page,findings:[]})
    result.get(key)!.findings.push({ finding, index, hit:-1 })
  }
  const sorted = [...result.values()].sort((a,b)=>(a.page ?? Infinity)-(b.page ?? Infinity))
  let hit = 0
  for (const group of sorted) {
    if (group.page !== null) for (const row of group.findings) row.hit = hit++
  }
  return sorted
})
function excerpt(finding: SensitiveFinding) {
  const raw = finding.context ?? ''
  const at = raw.indexOf(finding.matched_text)
  if (at < 0) return raw.slice(0,48)
  const start = Math.max(0,at-16), end = at+finding.matched_text.length+22
  return (start ? '…' : '') + raw.slice(start,end) + (end<raw.length ? '…' : '')
}
// 摘录里标出命中词，文字内容不变。
function Marked({ text, term }: { text: string; term: string }) {
  const at = term ? text.indexOf(term) : -1
  return at < 0 ? text : [text.slice(0,at), h('mark',term), text.slice(at+term.length)]
}
Marked.props = ['text','term']
const hits = computed(() => groups.value.filter(g => g.page !== null).flatMap(g => g.findings.map(row => row.finding)))
const active = ref(-1)
const previewKind = ref<'anonymous' | 'original'>()
const preview = computed(() => previewKind.value === 'original' ? original.value : previewKind.value && file.value)
const controls = ref<InstanceType<typeof ManuscriptControls>>()
const reader = ref<InstanceType<typeof ManuscriptPage>>()
const panel = ref<HTMLElement>(), panelRoot = ref<HTMLElement>()
const page = ref(1), pages = ref(0), zoom = ref(0), fit = ref(0), fitWidth = ref(true)
let returnTo: HTMLElement | undefined
function clearPreview() {
  active.value = -1
  previewKind.value = undefined
  returnTo = undefined
  zoom.value = fit.value = pages.value = 0
  fitWidth.value = true
}
function closePreview() {
  const origin = returnTo
  clearPreview()
  nextTick(() => origin?.focus())
}
watch(() => [props.detail,props.school,props.invalidated,auth.sessionVersion,auth.user], () => {
  clearPreview()
  selection.value = []
}, {deep:true,flush:'sync'})
watch(canRedact, () => { selection.value = [] })
defineExpose({ selectedCount: computed(() => selection.value.length) })
function clearSelection() {
  const first = selection.value[0]
  selection.value = []
  // 「取消勾选」随即消失，焦点退回第一处勾选项。
  nextTick(() => panelRoot.value?.querySelector<HTMLElement>(`[data-redact-index="${first}"]`)?.focus())
}
function openHit(index: number) {
  const target = hits.value[index]?.page_number
  if (target) jump(target, index)
}
function jump(target: number, hitIndex = -1) {
  if (stale.value || !file.value || target < 1 || target > (source.value?.page_count ?? 0)) return
  if (props.externalReader) {
    active.value = hitIndex
    emit('locate', target, hits.value[hitIndex]?.matched_text ?? '')
    return
  }
  openPdf('anonymous', target, hitIndex)
}
function openPdf(kind: 'anonymous' | 'original', target = previewKind.value ? page.value : 1, hitIndex = -1) {
  const origin = document.activeElement
  const fromReport = !panel.value?.contains(origin)
  if (fromReport && origin instanceof HTMLElement) returnTo = origin
  const sameHit = kind === previewKind.value && target === page.value && hitIndex === active.value
  previewKind.value = kind
  page.value = target
  active.value = hitIndex
  nextTick(() => {
    if (sameHit) reader.value?.highlight()
    if (fromReport) {
      panel.value?.focus({preventScroll:true})
      panel.value?.scrollIntoView?.({block:'nearest'})
    }
  })
}
</script>
<template>
<section ref="panelRoot" class="sensitive-panel" aria-label="匿名材料检测" data-sensitive-report>
  <header><div><h2>匿名材料检测</h2><p v-if="!externalReader">页码按 PDF 物理顺序从 1 开始，与正文印刷页码可能不同。</p></div>
    <button v-if="school ? detail.stage === 'PREPARING' : detail.stage === 'DRAFT'" type="button" data-run-sensitive :disabled="busy || disabled" @click="$emit('check')">{{busy ? '正在检测…' : school ? '重新检测匿名版' : '保存并检测匿名版'}}</button>
  </header>
  <nav v-if="school && !externalReader && (file || original)" aria-label="核对当前版本材料">
    <button v-if="file" type="button" data-preview-anonymous :disabled="busy" @click="openPdf('anonymous')">查看匿名稿</button>
    <button v-if="original" type="button" data-preview-original :disabled="busy" @click="openPdf('original')">查看原稿</button>
  </nav>
  <nav v-if="externalReader && hits.length>1" aria-label="逐条核查">
    <button type="button" :disabled="active<1" @click="openHit(active-1)">上一处</button>
    <span>{{active < 0 ? '共 '+hits.length+' 处' : (active+1)+' / '+hits.length}}</span>
    <button type="button" :disabled="active>=hits.length-1" @click="openHit(active+1)">下一处</button>
  </nav>
  <div class="review-layout" :class="{split:preview}"><div>
  <Transition name="report" mode="out-in">
    <p v-if="externalReader && stale && detail.stage!=='PREPARING'" key="past" class="note">当前材料暂无有效检测依据</p>
    <p v-else-if="stale" key="stale" role="status" class="note" :class="{ warn:report.auto_conclusion }">{{report.auto_conclusion ? '检测依据已变化或旧报告缺少来源记录 请重新检测后核验' : '尚无当前材料检测报告 请上传匿名 PDF 后检测'}}</p>
    <div v-else key="current">
      <p class="conclusion"><strong>{{externalReader && report.auto_conclusion==='REVIEW_REQUIRED' ? '自动检测需复核' : conclusion}}</strong> · {{format ? '检测规则版本' : '本校词表版本'}} {{source?.terms_version}} · {{source?.page_count}} 页 <span v-if="report.manual_conclusion">· 人工核验 {{report.manual_conclusion === 'PASS' ? '已通过' : '已退回'}}</span></p>
      <div v-if="source?.uncertain">
        <p role="status" class="caution-note">部分内容无法可靠提取，需人工核验</p>
        <div v-if="source.uncertain_pages.length" class="uncertain-pages">
          <button v-for="n in source.uncertain_pages" :key="n" type="button"
            :data-uncertain-page="n" :disabled="busy"
            :aria-label="`查看匿名稿第 ${n} 页`" @click="jump(n)">物理页 {{ n }}</button>
        </div>
      </div>
      <p v-if="source?.title_status === 'TITLE_NOT_FOUND'" class="caution-note" data-title-warning>前两页未找到登记标题的文字，请人工核对题名</p>
      <p v-else-if="source?.title_status === 'NOT_CHECKED'" class="caution-note">未能核对题名，请检查登记标题和前两页文字</p>
      <p v-else-if="source?.title_status === 'FOUND'">前两页已找到登记标题的文字</p>
      <p v-if="!format">本次未检查 PDF 格式</p>
      <section v-else-if="requirements.length" class="format-check" aria-label="PDF 格式检查" data-format-check>
        <details>
          <summary>格式检查 · {{format.issues.length ? format.issues.length+' 项提示' : '未发现问题'}}<span>本次要求</span></summary>
          <p>{{requirements.join(' · ')}}</p>
        </details>
        <div v-for="(issue, i) in format.issues" :key="i">
          <p :class="{ uncertain:issue.uncertain }">{{issue.message}}</p>
          <div v-if="issue.pages.length" class="uncertain-pages">
            <button v-for="n in issue.pages" :key="n" type="button"
              :data-format-page="n" :disabled="busy"
              :aria-label="`核对匿名稿第 ${n} 页纸张尺寸`" @click="jump(n)">物理页 {{n}}</button>
          </div>
        </div>
      </section>
      <p v-if="!groups.length && !externalReader" class="note">未发现身份信息或本校词表命中，仍需人工核对材料。</p>
      <p v-if="canRedact && file?.requires_reupload_for_transform && hits.length">
        当前匿名版沿用旧稿，请重新上传并检测后再替换。
      </p>
      <div v-if="eligible.size" class="redact-tools" :class="{ active:selection.length }">
        <span v-if="selection.length" role="status">已勾选 {{ selection.length }} 处{{ selection.length >= 50 ? '，一次最多选 50 项' : '' }}</span>
        <span v-else>勾选要替换的词，同页同词一并处理</span>
        <button v-if="selection.length" type="button" data-clear-redact :disabled="busy || disabled" @click="clearSelection">取消勾选</button>
        <button type="button" class="primary" data-redact-preview :disabled="busy || disabled || !selection.length"
          @click="emit('redact', [...selection])">预览替换{{ selection.length ? '（'+selection.length+'）' : '' }}</button>
      </div>
      <p v-if="canRedact && (source?.uncertain || groups.some(g => g.page === null))">
        扫描页和文件属性请在源文件中修改后重新上传，登记信息可在表单中修改。
      </p>
      <TransitionGroup name="report" tag="div">
        <section v-for="group in groups" :key="group.label" class="finding-group">
          <h3 v-if="!externalReader || group.page === null">{{group.label}}</h3>
          <ul><li v-for="{finding,index,hit} in group.findings" :key="index" :class="{ block:finding.severity === 'BLOCK' }">
            <label v-if="eligible.has(index)">
              <input v-model="selection" type="checkbox" :value="index" :data-redact-index="index"
                :aria-label="`替换第 ${group.page} 页的${finding.matched_text}`"
                :disabled="busy || disabled || (selection.length >= 50 && !selection.includes(index))" />
              <strong><span class="severity">{{finding.severity === 'BLOCK' ? '阻断' : '待核查'}}</span><span class="dot"> · </span>{{finding.matched_text}}</strong>
            </label>
            <strong v-else><span class="severity">{{finding.severity === 'BLOCK' ? '阻断' : '待核查'}}</span><span class="dot"> · </span>{{finding.matched_text}}</strong>
            <button v-if="group.page !== null" type="button" :data-open-hit="hit" :aria-current="active === hit || undefined"
              :data-preview-page="!externalReader && index === group.findings[0]?.index ? group.page : undefined"
              @click="openHit(hit)">{{externalReader ? '定位第 '+group.page+' 页' : '定位此处'}}</button>
            <details v-if="externalReader && finding.context && finding.context.length>48" class="excerpt">
              <summary><Marked :text="excerpt(finding)" :term="finding.matched_text" /><span>展开上下文</span></summary>
              <p class="context"><Marked :text="finding.context ?? ''" :term="finding.matched_text" /></p>
            </details><p v-else class="context"><Marked :text="finding.context ?? ''" :term="finding.matched_text" /></p><small v-if="finding.description">{{finding.description}}</small></li></ul>
        </section>
      </TransitionGroup>
    </div>
  </Transition>
  </div>
  <div v-if="preview" ref="panel" tabindex="-1" class="pdf-preview" aria-label="核对材料"
    @keydown.esc.stop="closePreview" @keydown="controls?.turnByKey($event)">
    <header>
      <nav v-if="previewKind === 'anonymous' && hits.length" aria-label="逐条核查">
        <button type="button" data-prev-hit :disabled="active < 1" @click="openHit(active-1)">上一处</button>
        <span v-if="active >= 0" role="status">第 {{ active+1 }} / {{ hits.length }} 处 · {{ hits[active]?.matched_text }}</span>
        <button type="button" data-next-hit :disabled="active >= hits.length-1" @click="openHit(active+1)">下一处</button>
      </nav>
      <button type="button" @click="closePreview">关闭预览</button>
    </header>
    <div class="reader-tools" role="group" aria-label="阅读工具">
      <ManuscriptControls ref="controls" :page="page" @update:page="page = $event; active = -1"
        v-model:zoom="zoom" v-model:fit-width="fitWidth" :count="pages" :scale="zoom || fit"
        :hit="previewKind === 'anonymous' && active >= 0" @focus-hit="reader?.highlight()" />
    </div>
    <div class="reader-body">
      <ManuscriptPage ref="reader" :key="preview.file_id" :source="preview.file_id" :page="page"
        :zoom="zoom" :fit-width="fitWidth" :term="hits[active]?.matched_text ?? ''"
        :label="previewKind === 'original' ? '论文原稿 · 仅供校内核对' : '匿名稿'"
        @loaded="pages = $event" @fit="fit = $event" @denied="!school && emit('unavailable')" />
    </div>
  </div>
  </div>
</section>
</template>
<style scoped>
.sensitive-panel { display:grid; gap:.625rem; padding:1rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); color:var(--color-text-body); animation:appear var(--duration-base) var(--ease-standard); }
header { display:flex; align-items:center; justify-content:space-between; gap:.75rem 1rem; }
h2 { margin:0; color:var(--color-text-strong); font-size:1rem; font-weight:600; }
h3 { margin:0; color:var(--color-text-strong); font-size:.875rem; font-weight:600; font-variant-numeric:tabular-nums; }
p { margin:.375rem 0; color:var(--color-text-secondary); font-size:.8125rem; line-height:1.65; }
small { color:var(--color-text-secondary); font-size:.8125rem; line-height:1.5; }
nav { display:flex; align-items:center; gap:.5rem; }
nav span { font-size:.8125rem; font-variant-numeric:tabular-nums; }

.sensitive-panel button { min-height:2rem; padding:0 .625rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); color:var(--color-primary); font-size:.8125rem; font-weight:550; cursor:pointer; transition:color var(--duration-fast),background-color var(--duration-fast),border-color var(--duration-fast); }
.sensitive-panel button:hover:enabled { border-color:var(--color-border-hover); background:var(--color-surface-hover); }
.sensitive-panel button:active:enabled { background:var(--color-surface-selected); }
.sensitive-panel button:disabled { color:var(--color-text-disabled); cursor:default; }
header > button { flex:none; }

/* 结论与提示 */
.conclusion strong { color:var(--color-text-strong); font-weight:600; }
.conclusion { font-variant-numeric:tabular-nums; }
.note { padding:.625rem .75rem; border:1px solid var(--color-border); border-radius:var(--radius-sm); background:var(--color-fill); }
.note.warn { color:var(--color-status-warning-fg); background:var(--color-status-warning-bg); border-color:var(--color-status-warning-border); }
.caution-note,.format-check .uncertain { color:var(--color-warning); }
.uncertain-pages { display:flex; flex-wrap:wrap; gap:.375rem; max-height:8rem; overflow:auto; padding:.25rem 0; font-variant-numeric:tabular-nums; }
.format-check { margin:.5rem 0; padding:.5rem .75rem; border-radius:var(--radius-sm); background:var(--color-fill); font-size:.8125rem; overflow-wrap:anywhere; }
.format-check summary { cursor:pointer; color:var(--color-text-body); font-weight:600; line-height:1.65; }
.format-check summary span { margin-left:.5rem; color:var(--color-primary); font-weight:400; white-space:nowrap; }
.format-check p { margin:.25rem 0 0; }

/* 逐条命中：级别、原词、定位在首行，摘录在下 */
.finding-group { margin-top:.75rem; }
.finding-group h3 { padding-bottom:.5rem; }
ul { margin:0; padding:0; list-style:none; }
li { display:flex; flex-wrap:wrap; align-items:center; gap:.375rem .75rem; padding:.75rem 0; border-top:1px solid var(--color-border-subtle); font-size:.8125rem; }
li:has([aria-current=true]) { background:var(--color-surface-selected); box-shadow:-.5rem 0 var(--color-surface-selected),.5rem 0 var(--color-surface-selected); }
li > :is(strong,label) { flex:1 1 9rem; min-width:0; }
li strong { color:var(--color-text-strong); font-size:.875rem; font-weight:600; line-height:1.5; }
.severity { display:inline-block; margin-right:.5rem; padding:0 .375rem; border:1px solid var(--color-status-warning-border); border-radius:var(--radius-xs); background:var(--color-status-warning-bg); color:var(--color-status-warning-fg); font-size:.75rem; font-weight:550; line-height:1.25rem; }
.block .severity { color:var(--color-status-danger-fg); background:var(--color-status-danger-bg); border-color:var(--color-status-danger-border); }
.dot { display:none; }
li > :is(.context,.excerpt,small) { flex:1 0 100%; min-width:0; margin:0; }
.context { white-space:pre-wrap; overflow-wrap:anywhere; color:var(--color-text-body); }
.finding-group :deep(mark) { padding:0 .1em; border-radius:2px; color:inherit; background:var(--color-status-warning-border); }
.finding-group label { cursor:pointer; }
.finding-group label input { scroll-margin-block:5rem 9rem; width:1rem; height:1rem; margin-right:.5rem; accent-color:var(--color-primary); vertical-align:middle; }
.sensitive-panel [aria-current=true] { border-color:var(--color-primary); }
.excerpt { line-height:1.55; }
.excerpt summary { cursor:pointer; color:var(--color-text-body); list-style:none; }
.excerpt summary > span { margin-left:.5rem; color:var(--color-primary); }
.excerpt[open] summary { font-size:0; }
.excerpt[open] summary > span,.excerpt[open] summary :deep(mark) { display:none; }
.excerpt[open] summary::before { content:'收起上下文'; font-size:.8125rem; color:var(--color-primary); }

/* 内嵌阅读区 */
.review-layout,.review-layout > div { min-width:0; overflow-wrap:anywhere; }
.pdf-preview { font-size:.8125rem; }
.pdf-preview header { flex-wrap:wrap; gap:.5rem; }
.pdf-preview header > button { margin-left:auto; }
.pdf-preview nav button { flex:none; }
.reader-tools,.redact-tools { display:flex; align-items:center; flex-wrap:wrap; justify-content:space-between; gap:.375rem; margin-block:.5rem; }
.reader-body { display:grid; grid-template-rows:auto minmax(0,1fr); height:clamp(18rem,60vh,48rem); border:1px solid var(--color-border); border-radius:var(--radius-sm); background:var(--color-page); }

/* 勾选后吸附在命中列表顶部，核对后面的命中时仍可直接预览 */
.redact-tools { gap:.375rem .5rem; color:var(--color-text-secondary); font-size:.8125rem; font-variant-numeric:tabular-nums; }
.redact-tools > span { flex:1; }
.redact-tools.active { position:sticky; top:.5rem; z-index:2; padding:.5rem .5rem .5rem .75rem; border:1px solid var(--color-primary-border); border-radius:var(--radius-sm); background:var(--color-primary-50); color:var(--color-text-strong); box-shadow:var(--shadow-sm); }
.redact-tools [data-clear-redact] { border-color:transparent; background:none; }
.redact-tools .primary:enabled { color:var(--color-text-inverse); background:var(--color-primary); border-color:var(--color-primary); }
.redact-tools .primary:hover:enabled { background:var(--color-primary-hover); border-color:var(--color-primary-hover); }
.redact-tools .primary:active:enabled { background:var(--color-primary-active); border-color:var(--color-primary-active); }
@media(min-width:850px) {
  .review-layout.split { display:grid; grid-template-columns:minmax(0,2fr) minmax(0,3fr); gap:1rem; }
  .pdf-preview { position:sticky; top:1rem; align-self:start; }
}
@media(max-width:760px) { .sensitive-panel button { min-height:2.5rem; } }
@media(max-width:600px) { header { align-items:flex-start; flex-wrap:wrap; } }

.report-enter-active,.report-leave-active,.report-move { transition:opacity var(--duration-fast),transform var(--duration-fast); }
.report-enter-from,.report-leave-to { opacity:0; transform:translateY(-4px); }
@keyframes appear { from { opacity:0; transform:translateY(4px); } to { opacity:1; transform:none; } }
@media(prefers-reduced-motion:reduce) { *,.report-enter-active,.report-leave-active,.report-move { transition:none; animation:none; } }
</style>
