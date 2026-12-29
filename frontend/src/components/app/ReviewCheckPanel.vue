<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { apiErrorCode } from '@/api/errors'
import { getReviewChecks, type CheckAck, type CheckFinding, type CheckReport, type CheckTarget } from '@/api/reviewChecks'
import { checkLabels } from '@/modules/review/checkLabels'
import type { ReviewRuleDimension, ReviewScoreInput } from '@/modules/review/scoring'

const props = defineProps<{ target: CheckTarget; payload: ReviewScoreInput | null; dimensions?: readonly ReviewRuleDimension[] }>()
const emit = defineEmits<{
  ack: [value: CheckAck | null]
  locate: [finding: CheckFinding]
  apply: [finding: CheckFinding, original: string]
  checkError: [error: unknown]
}>()
const root = ref<HTMLElement>()
const report = ref<CheckReport | null>(null)
const confirmed = ref<string[]>([])
const loading = ref(false)
const error = ref('')
const edited = ref(false)
const page = ref<Record<string, number>>({})
const pageSize = 3
let generation = 0

const labels: Record<string, string> = { overallComment: '总体评价', issues: '主要问题', revisionAdvice: '修改建议',
  strengths: '主要优点', recommendation: '专家建议' }

function fieldLabel(field: string) {
  return labels[field] ?? props.dimensions?.find(item => 'evaluations.' + item.key === field)?.label ?? '分项评价'
}

const similarity = computed(() => report.value?.similarity)
const topicNote = computed(() => {
  const topic = report.value?.relevance
  if (!topic) return ''
  if (topic.status === 'UNAVAILABLE') return topic.correction
    ? '更正时仅对照匿名题名，题名线索不足，未能核对主题。'
    : '材料文字不足，未能核对主题，请人工确认。'
  const scope = topic.correction ? '更正时仅对照匿名题名'
    : topic.pages_checked ? `已对照匿名题名及 ${topic.pages_checked}/${topic.pages_total} 页可提取文字`
      : '正文无法可靠读取，仅对照匿名题名'
  if (topic.status === 'NO_SHARED_TERMS') return scope + '，请核对下方标记的主题。'
  if (topic.status === 'INSUFFICIENT_TERMS') return scope + '，主题线索不足，请人工核对。'
  return scope + '，有相同词组，仍需核对具体论点。'
})
const groups = computed(() => {
  const byCode = new Map<string, CheckFinding[]>()
  for (const finding of report.value?.findings ?? []) {
    if (!byCode.has(finding.code)) byCode.set(finding.code, [])
    byCode.get(finding.code)!.push(finding)
  }
  const order = [...new Set([...Object.keys(checkLabels), ...byCode.keys()])]
  return order.filter(code => byCode.has(code)).map(code => ({
    code, label: checkLabels[code] ?? '词表提示', findings: byCode.get(code)!,
  }))
})
const remaining = computed(() => groups.value.length - confirmed.value.length)
const acknowledgement = computed<CheckAck | null>(() => report.value && !remaining.value
  ? { payload_hash: report.value.payload_hash, rule_version: report.value.rule_version, codes: groups.value.map(g => g.code).sort() } : null)
watch(acknowledgement, value => emit('ack', value), { immediate: true, flush: 'sync' })

function reset() {
  generation++
  report.value = null
  confirmed.value = []
  page.value = {}
  error.value = ''
  loading.value = false
}
watch([() => props.target.id, () => props.target.kind, () => JSON.stringify(props.payload)], ([id, kind], [oldId, oldKind]) => {
  edited.value = id === oldId && kind === oldKind && (edited.value || !!report.value || loading.value)
  reset()
}, { flush: 'sync' })
onBeforeUnmount(() => { generation++ })

function requireRecheck() {
  reset()
  error.value = '检查依据已变化，当前意见已保留，请重新检查。'
  root.value?.focus()
  root.value?.scrollIntoView?.({ block: 'start' })
}
defineExpose({ requireRecheck })

async function check() {
  if (loading.value || !props.payload) return
  reset()
  const own = generation
  loading.value = true
  edited.value = false
  try {
    const data = await getReviewChecks(props.target, props.payload)
    if (own !== generation) return
    if (data.status !== 'COMPLETE') throw new Error('检查未完成，请重试')
    report.value = data
    await nextTick()
    if (own === generation) root.value?.scrollIntoView?.({ block: 'start' })
  } catch (err) {
    if (own !== generation) return
    if (apiErrorCode(err) === 'VALIDATION_FAILED') {
      error.value = '请核对评分和必填评语，每项最多 10000 字，合计最多 30000 字。'
    } else {
      error.value = err instanceof Error && !apiErrorCode(err) ? err.message : '评语检查未完成，当前输入已保留，请重试。'
    }
    emit('checkError', err)
  } finally { if (own === generation) loading.value = false }
}

// The API uses Unicode code points. Index a field once, including when a term occurs many times.
const points = computed(() => {
  const fields = new Map<string, string[]>()
  for (const { field } of report.value?.findings ?? []) {
    if (fields.has(field)) continue
    const value = field.startsWith('evaluations.')
      ? props.payload?.evaluations?.[field.slice(12) as keyof NonNullable<ReviewScoreInput['evaluations']>]
      : props.payload?.[field as keyof ReviewScoreInput]
    fields.set(field, Array.from(typeof value === 'string' ? value : ''))
  }
  return fields
})
function visible(findingList: CheckFinding[], offset = 0) {
  return findingList.slice(offset, offset + pageSize).map(finding => {
    const { field, start, end } = finding
    const text = points.value.get(field) ?? []
    const match = text.slice(start, end).join('')
    const truncated = end - start > 100
    return {
      finding, match, before: text.slice(Math.max(0, start - 12), start).join(''),
      highlight: truncated ? text.slice(start, start + 98).join('') + '…' : match,
      after: truncated ? '' : text.slice(end, end + 12).join(''),
    }
  })
}
</script>

<template>
  <section ref="root" class="review-checks" tabindex="-1" aria-label="评语提交前检查">
    <div class="check-heading">
      <h3>评语提交前检查</h3>
      <button type="button" class="run" data-action="check-comments" :disabled="loading || !payload" @click="check">
        {{ loading ? '正在检查…' : error ? '重试检查' : report || edited ? '重新检查' : '检查当前评语' }}
      </button>
    </div>
    <p v-if="!payload">请先填完各项评分。未填完可保存草稿。</p>
    <p v-else-if="error" role="alert">{{ error }}</p>
    <p v-else-if="!report && !loading">{{ edited ? '内容已修改，请重新检查后再提交。' : '核对主题、错词、敏感信息、结论和重复内容。检查不会改写原文。' }}</p>
    <template v-if="report">
      <p v-if="groups.length" role="status" class="progress">
        {{ groups.length }} 类提示 · {{ report.findings.length }} 处
        <strong :class="{ done: !remaining }">{{ remaining ? '待核对 ' + remaining + ' 类' : '已全部核对' }}</strong>
      </p>
      <p v-else role="status">{{ topicNote || '本轮规则未命中提示，请核对后提交。' }}</p>
      <p v-if="groups.length && topicNote">{{ topicNote }}</p>
      <details>
        <summary>检查依据<template v-if="similarity"> · 本人历史 {{ similarity.coverage.examined }} 份</template></summary>
        <p v-if="report.relevance">对照评语与材料中的连续三个汉字或英文词，排除部分常用词。明确描述的研究主题缺少相同词组时提示核对。近义表达、图表和扫描件可能无法识别。</p>
        <p data-check-coverage>词表 {{ report.coverage.dictionary_version }} · {{ report.coverage.dictionary_entries }} 条词条</p>
        <p v-if="report.coverage.category_counts">错词 {{ report.coverage.category_counts.typo ?? 0 }} 条，措辞 {{ report.coverage.category_counts.wording ?? 0 }} 条，私下联系 {{ report.coverage.category_counts.contact ?? 0 }} 条</p>
        <p>{{ report.coverage.description }}</p>
        <section v-if="similarity" aria-label="本人历史评语范围内相似性提示">
          <h4>本人历史评语范围内相似性提示</h4>
          <p>仅比较本人过去 {{ similarity.coverage.window_days }} 天内最近 {{ similarity.coverage.limit }} 份有效结果，排除本任务全部版本。</p>
          <p v-if="similarity.coverage.truncated">历史结果超过上限，仅检查最近 {{ similarity.coverage.limit }} 份。</p>
          <p v-if="similarity.status === 'NO_HISTORY'">没有可比较的本人历史评语。</p>
          <p v-else-if="similarity.status === 'INSUFFICIENT_TEXT'">去除通用模板后不足20个字符，本次未作相似性判断。</p>
          <p v-else>命中 {{ similarity.hit_count }} 份，最高字符 3-gram Jaccard 相似度 {{ similarity.max_similarity.toFixed(3) }}（近似阈值 {{ similarity.threshold }}，至少 40 字符）。相似度仅用于提示重复。</p>
        </section>
        <small>规则 {{ report.rule_version }}</small>
      </details>
      <section v-for="{code, label, findings} in groups" :key="code" class="check-category" :aria-label="label">
        <h4>{{ label }}
          <span class="badge">{{ findings.length }} 处</span>
          <span class="badge" :class="confirmed.includes(code) ? 'done' : 'todo'">{{ confirmed.includes(code) ? '已核对' : '待核对' }}</span>
        </h4>
        <div v-for="{finding, before, match, highlight, after} in visible(findings, page[code])"
          :key="finding.field + ':' + finding.start + ':' + finding.end" class="finding">
          <p><b>{{ fieldLabel(finding.field) }}</b><template v-if="!finding.suggestion"> · {{ finding.message }}</template></p>
          <p class="excerpt">{{ before }}<mark>{{ highlight }}</mark>{{ after }}</p>
          <p v-if="finding.suggestion && (code !== 'SUSPECTED_TYPO' || finding.field === 'recommendation')">{{ finding.suggestion }}</p>
          <div class="links">
            <button type="button" :aria-label="'定位评语 · ' + fieldLabel(finding.field) + ' · ' + label" @click="emit('locate', finding)">定位评语</button>
            <button v-if="code === 'REPEATED_SENTENCE' && finding.related" type="button"
              :aria-label="'对照另一处 · ' + fieldLabel(finding.related.field)"
              @click="emit('locate', { ...finding, ...finding.related })">对照另一处</button>
            <button v-if="code === 'SUSPECTED_TYPO' && finding.suggestion && match && finding.field !== 'recommendation'"
              type="button" data-apply-typo @click="emit('apply', finding, match)">改为「{{ finding.suggestion }}」</button>
          </div>
        </div>
        <div v-if="findings.length > pageSize" class="links">
          <button type="button" :disabled="!page[code]" @click="page[code] = (page[code] ?? 0) - pageSize">上一组</button>
          <span>{{ (page[code] ?? 0) + 1 }}–{{ Math.min((page[code] ?? 0) + pageSize, findings.length) }} / {{ findings.length }}</span>
          <button type="button" :disabled="(page[code] ?? 0) + pageSize >= findings.length" @click="page[code] = (page[code] ?? 0) + pageSize">下一组</button>
        </div>
        <label><input v-model="confirmed" type="checkbox" :value="code" :data-check-code="code"
          :aria-label="'已核对并保留 · ' + label + ' ' + findings.length + ' 处'">
          已核对{{ findings.length > 1 ? '本类 ' + findings.length + ' 处' : '' }}，保留当前意见</label>
      </section>
    </template>
  </section>
</template>

<style scoped>
.review-checks {
  display: grid;
  min-width: 0;
  gap: .625rem;
  padding-top: 1rem;
  border-top: 1px solid var(--color-border);
  color: var(--color-text-body);
  font-size: .8125rem;
  line-height: 1.6;
  overflow-wrap: anywhere;
  scroll-margin-block: 6rem;
}
.check-heading, .progress, .links, h4, label { display: flex; flex-wrap: wrap; align-items: center; gap: .375rem .5rem; }
.check-heading, .progress { justify-content: space-between; }
h3, h4, p { margin: 0; }
h3 { color: var(--color-text-strong); font-size: 1rem; font-weight: 600; }
h4 { color: var(--color-text-strong); font-size: .875rem; font-weight: 600; }
b { color: var(--color-text-primary); font-weight: 550; }
small { color: var(--color-text-secondary); font-size: .75rem; }
[role='alert'] { color: var(--color-danger); }

button, summary { color: var(--color-primary); cursor: pointer; }
button { min-height: 2rem; border-radius: var(--radius-xs); font-weight: 550; }
button:enabled:hover, summary:hover { color: var(--color-primary-active); text-decoration: underline; text-underline-offset: .25em; }
button:disabled { color: var(--color-text-disabled); cursor: not-allowed; }
.run, [data-apply-typo] {
  padding: 0 .75rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}
.run:enabled:hover, [data-apply-typo]:hover { border-color: var(--color-border-hover); background: var(--color-primary-50); text-decoration: none !important; }
.run:disabled { border-color: var(--color-border); background: var(--color-fill); }

.progress { font-variant-numeric: tabular-nums; }
.progress strong { color: var(--color-warning); font-weight: 550; }
.progress strong.done { color: var(--color-success); }

details { padding: .25rem .75rem; border-radius: var(--radius-sm); background: var(--color-fill); }
details[open] { display: grid; gap: .375rem; padding-bottom: .625rem; }
summary { min-height: 2rem; line-height: 2rem; }
details h4 { font-size: .8125rem; }
details section { display: grid; gap: .25rem; }

.check-category { display: grid; gap: .5rem; padding-top: .75rem; border-top: 1px solid var(--color-border); }
.badge {
  padding: .0625rem .5rem;
  border: 1px solid var(--color-status-neutral-border);
  border-radius: var(--radius-xs);
  background: var(--color-status-neutral-bg);
  color: var(--color-status-neutral-fg);
  font-size: .75rem;
  font-weight: 550;
  font-variant-numeric: tabular-nums;
  line-height: 1.25rem;
}
.badge.todo { border-color: var(--color-status-warning-border); background: var(--color-status-warning-bg); color: var(--color-status-warning-fg); }
.badge.done { border-color: var(--color-status-success-border); background: var(--color-status-success-bg); color: var(--color-status-success-fg); }
.finding { display: grid; gap: .25rem; }
.finding + .finding { padding-top: .5rem; border-top: 1px solid var(--color-border-subtle); }
.excerpt {
  padding: .5rem .625rem;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-sm);
  background: var(--color-paper);
  color: var(--color-text-primary);
  font-size: .875rem;
  line-height: 1.7;
  white-space: pre-wrap;
}
mark { padding-inline: .1em; border-radius: 2px; background: var(--color-status-warning-border); color: var(--color-text-strong); }
.links { gap: .25rem 1rem; }
.links span { color: var(--color-text-secondary); font-variant-numeric: tabular-nums; }
label { min-height: 2.25rem; color: var(--color-text-primary); cursor: pointer; }
input { width: 1rem; height: 1rem; accent-color: var(--color-primary); }
@media (max-width: 640px) {
  button, label, summary { min-height: 2.5rem; }
  summary { line-height: 2.5rem; }
}
</style>
