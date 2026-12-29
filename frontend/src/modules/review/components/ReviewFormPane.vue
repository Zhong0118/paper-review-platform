<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import {
  REVIEW_SCORE_TEMPLATE,
  hasAllScores,
  validateReviewInput,
  type ReviewDimensionKey,
  type ReviewRuleDimension,
  type ReviewScoreDraft,
  type ReviewScoreInput,
} from '../scoring'
import ScoreDimensionInput from './ScoreDimensionInput.vue'
import ReviewCheckPanel from '@/components/app/ReviewCheckPanel.vue'
import type { CheckAck, CheckFinding, CheckTarget } from '@/api/reviewChecks'

const props = defineProps<{
  locked: boolean
  submitted?: boolean
  saving?: boolean
  hideExit?: boolean
  checkTarget?: CheckTarget
  anonymousId?: string
  /** 已保存草稿（刷新后回填表单；缺省/空则保持空表单）。 */
  draft?: ReviewScoreDraft | null
  dimensions?: ReviewRuleDimension[]
}>()
const emit = defineEmits<{
  save: [input: ReviewScoreDraft]
  /** 输入变化自动保存（表单内防抖 800ms 后发出，页面收到即落盘）。 */
  autosave: [input: ReviewScoreDraft]
  submit: [input: ReviewScoreInput, ack?: CheckAck]
  checkError: [error: unknown]
  edited: [input: ReviewScoreDraft]
  exit: []
}>()

const checkAck = ref<CheckAck | null>(null)
const checks = ref<InstanceType<typeof ReviewCheckPanel>>()
const formElement = ref<HTMLElement | null>(null)

const dimensions = computed<readonly ReviewRuleDimension[]>(() => props.dimensions ?? REVIEW_SCORE_TEMPLATE)
const scores = reactive<Record<ReviewDimensionKey, number | null>>({
  topicValue: null, literatureTheory: null, methodology: null,
  innovation: null, writingStandards: null, resultsWorkload: null,
})
// 每维「可选评价」（缺省的维度不进入提交载荷）。
const evaluations = reactive<Record<string, string>>({})

const recommendations = computed(() => {
  const options = ['建议通过', '建议修改', '不通过']
  const saved = props.draft?.recommendation
  if (saved && !options.includes(saved)) options.unshift(saved)
  return options
})
const recommendation = ref(props.checkTarget ? '' : '建议通过')
const strengths = ref('')
const issues = ref('')
const revisionAdvice = ref('')
const overallComment = ref('')

let applyingDraft = false
let autosaveTimer: ReturnType<typeof setTimeout> | null = null

/** 回填已保存草稿（页面刷新后恢复表单内容）。 */
function applyDraft(draft: ReviewScoreDraft | null | undefined) {
  if (!draft) return
  applyingDraft = true
  if (autosaveTimer !== null) clearTimeout(autosaveTimer)
  for (const dimension of dimensions.value) {
    const value = draft[dimension.key]
    scores[dimension.key] = Number.isFinite(value) ? value : null
  }
  recommendation.value = draft.recommendation ?? (props.checkTarget ? '' : '建议通过')
  strengths.value = draft.strengths ?? ''
  issues.value = draft.issues ?? ''
  revisionAdvice.value = draft.revisionAdvice ?? ''
  overallComment.value = draft.overallComment ?? ''
  for (const dimension of dimensions.value) {
    evaluations[dimension.key] = draft.evaluations?.[dimension.key] ?? ''
  }
  applyingDraft = false
}
// 草稿以属性传入（页面刷新后由服务读回）；页面再次装载时也会触发回填。
watch(
  () => props.draft,
  (draft) => applyDraft(draft),
  { immediate: true },
)

const unscored = computed(() => dimensions.value.filter(({ key }) => scores[key] === null))
const total = computed(() =>
  dimensions.value.reduce((sum, dimension) => sum + (scores[dimension.key] ?? 0), 0),
)
const maxTotal = computed(() =>
  dimensions.value.reduce((sum, dimension) => sum + dimension.max_score, 0),
)

const payload = (): ReviewScoreDraft => {
  const evaluationsPayload = Object.fromEntries(
    Object.entries(evaluations).filter(([, value]) => value.trim().length > 0),
  )
  return {
    ...scores,
    ...(Object.keys(evaluationsPayload).length > 0 ? { evaluations: evaluationsPayload } : {}),
    recommendation: recommendation.value,
    strengths: strengths.value,
    issues: issues.value,
    revisionAdvice: revisionAdvice.value,
    overallComment: overallComment.value,
  }
}

const fieldErrors = computed(() => validateReviewInput(payload(), dimensions.value))
const messages = computed(() => fieldErrors.value.filter(error => !unscored.value.some(item => item.key === error.field)))
const complete = computed(() => fieldErrors.value.length === 0)
const scoredInput = computed(() => {
  const input = payload()
  return hasAllScores(input) ? input : null
})

function submit() {
  if (!complete.value || !scoredInput.value || props.locked) return
  if (!props.checkTarget) emit('submit', scoredInput.value)
  else if (checkAck.value) emit('submit', scoredInput.value, checkAck.value)
}

// 自动保存：输入变化即触发防抖保存（评审修复：把「保存草稿」按钮扩展为真实自动保存）。
// 锁定时（提交后只读）不自动保存；输入停止 800ms 后发出 autosave 事件，页面收到即落盘。
function scheduleAutosave() {
  if (props.locked) return
  if (autosaveTimer !== null) clearTimeout(autosaveTimer)
  autosaveTimer = setTimeout(() => {
    autosaveTimer = null
    emit('autosave', payload())
  }, 800)
}

watch(
  [scores, evaluations, recommendation, strengths, issues, revisionAdvice, overallComment],
  () => { if (!props.locked && !applyingDraft) { emit('edited', payload()); scheduleAutosave() } },
  { deep: true, flush: 'sync' },
)

const nextStep = computed(() => {
  const error = fieldErrors.value[0]
  if (!error) return checkAck.value ? '' : '核对评语'
  if (unscored.value.some(item => item.key === error.field)) return '继续评分'
  return ({ overallComment: '补填总体评价', issues: '补填主要问题', revisionAdvice: '补填修改建议' } as Record<string, string>)[error.field] ?? '修正分值'
})

function focusNext() {
  const error = fieldErrors.value[0]
  if (error) locate(error)
  else formElement.value?.querySelector<HTMLElement>('.review-checks')?.focus()
}

function locate(finding: CheckFinding | { field: string }, original?: string) {
  const name = finding.field === 'issues' ? 'mainIssues' : finding.field
  const element = Array.from(formElement.value?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input,textarea,select') ?? [])
    .find(field => field.name === name)
  if (!element) return
  element.focus()
  element.scrollIntoView?.({ block: 'center' })
  if ('start' in finding && element instanceof HTMLTextAreaElement) {
    const points = Array.from(element.value)
    const start = points.slice(0, finding.start).join('').length
    const end = points.slice(0, finding.end).join('').length
    element.setSelectionRange(start, end)
    if (original && !props.locked && finding.code === 'SUSPECTED_TYPO' && finding.suggestion &&
        element.value.slice(start, end) === original) {
      element.setRangeText(finding.suggestion, start, end, 'select')
      // Keep edits, autosave and acknowledgement invalidation on the same v-model path.
      element.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }
}

function jumpTo(section: 'scores' | 'comment') {
  const field = section === 'scores' ? dimensions.value[0]?.key : 'overallComment'
  if (field) locate({ field })
}
defineExpose({ jumpTo, requireRecheck: () => checks.value?.requireRecheck() })

onBeforeUnmount(() => {
  if (autosaveTimer !== null) {
    clearTimeout(autosaveTimer)
    autosaveTimer = null
  }
})
</script>

<template>
  <section ref="formElement"
    class="review-form"
    :class="{ 'review-form--desk': !!$slots.status }"
    :data-review-locked="locked ? 'true' : 'false'"
    aria-labelledby="review-form-title"
  >
    <header>
      <h2 id="review-form-title" tabindex="-1">
        评阅意见 <small v-if="anonymousId" class="task-number">任务 {{ anonymousId }}</small>
      </h2>
      <p class="total" data-total-score>
        <template v-if="unscored.length">待评 {{ unscored.length }} 项 · 小计</template>
        <template v-else>总分</template>
        <strong>{{ total }} / {{ maxTotal }}</strong>
      </p>
      <slot name="status" />
    </header>
    <p v-if="!checkTarget && (submitted || locked)" class="locked-note">最终意见已提交并锁定，只能查看，不能再次编辑。</p>

    <div class="score-sheet">
      <ScoreDimensionInput
        v-for="dimension in dimensions"
        :key="dimension.key"
        :dimension-key="dimension.key"
        :label="dimension.label"
        :max="dimension.max_score"
        :guide="dimension.guide ?? ''"
        :model-value="scores[dimension.key]"
        :evaluation="evaluations[dimension.key] ?? ''"
        :locked="locked"
        @update:model-value="scores[dimension.key] = $event"
        @update:evaluation="evaluations[dimension.key] = $event"
      />
    </div>

    <p
      v-if="!locked && messages.length > 0"
      class="completeness"
      data-completeness
      role="alert"
    >
      提交前完整性检查：{{ messages.map((item) => item.message.replace(/。$/, '')).join('；') }}
    </p>

    <label>
      <span>{{ checkTarget ? '专家建议（选填）' : '评审结论' }}</span>
      <select v-model="recommendation" name="recommendation" :disabled="locked">
        <option v-if="checkTarget" value="">未填写评审建议</option>
        <option v-for="item in recommendations" :key="item">{{ item }}</option>
      </select>
    </label>
    <label>
      <span>总体评价（必填）</span>
      <textarea v-model="overallComment" name="overallComment" rows="5" :disabled="locked" />
    </label>
    <label>
      <span>主要优点（选填）</span>
      <textarea v-model="strengths" name="strengths" rows="3" :disabled="locked" />
    </label>
    <label>
      <span>主要问题（必填）</span>
      <textarea v-model="issues" name="mainIssues" rows="3" :disabled="locked" />
    </label>
    <label>
      <span>修改建议（必填）</span>
      <textarea v-model="revisionAdvice" name="revisionAdvice" rows="3" :disabled="locked" />
    </label>

    <ReviewCheckPanel v-if="checkTarget && !locked" ref="checks" :target="checkTarget" :payload="scoredInput" :dimensions="dimensions"
      @ack="checkAck = $event" @locate="locate" @apply="locate" @check-error="emit('checkError', $event)" />
    <footer v-if="!submitted || !checkTarget" class="actions">
      <button v-if="checkTarget && !locked && nextStep" type="button" class="next-step"
        data-action="next-review-step" @click="focusNext">{{ nextStep }}</button>
      <button
        type="button"
        class="quiet"
        data-action="save-review-draft"
        :disabled="locked || saving"
        @click="emit('save', payload())"
      >
        保存草稿
      </button>
      <button v-if="!hideExit" type="button" class="quiet" data-action="exit-review" :disabled="locked" @click="emit('exit')">
        暂存退出
      </button>
      <button
        type="button"
        class="primary"
        data-action="submit-final-review"
        :disabled="locked || !complete || (!!checkTarget && !checkAck)"
        @click="submit"
      >
        最终提交
      </button>
    </footer>
  </section>
</template>

<style scoped>
.review-form {
  display: grid;
  gap: 0.85rem;
  padding: 1rem;
  grid-template-columns: minmax(0, 1fr);
  border: 1px solid #d7dfe6;
  background: white;
}

.review-form header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: .25rem;
  padding-bottom: .65rem;
  border-bottom: 1px solid #e1e6ea;
}

.review-form--desk header, .review-form--desk .actions {
  position: sticky;
  z-index: 1;
  background: white;
  padding: .75rem 1rem;
  margin: 0 -1rem;
}
.review-form--desk header { top: 0; margin-top: -1rem; }
.review-form--desk .actions { bottom: 0; margin-bottom: -1rem; border-top: 1px solid var(--color-border); font-size: .8125rem; }
.review-form--desk :is(input, textarea, select, button) { scroll-margin-block: 6rem; }
.task-number {
  color: var(--color-text-secondary);
  font-family: var(--font-data);
  font-size: .75rem;
  font-weight: 500;
  white-space: nowrap;
}

.review-form h2 {
  margin: 0.12rem 0 0;
  font-family: var(--font-display);
  font-size: 1rem;
}

.review-form label,
.review-form label span {
  display: grid;
  gap: 0.35rem;
}

.review-form label span {
  color: #4b5965;
  font-size: 0.72rem;
  font-weight: 650;
}

.review-form select,
.review-form textarea {
  width: 100%;
  padding: 0.65rem;
  border: 1px solid #cbd4dc;
  border-radius: 0.3rem;
  background: #fbfcfe;
}

.review-form textarea {
  resize: vertical;
  line-height: 1.7;
}

.locked-note {
  margin: 0;
  padding: 0.65rem;
  background: #edf7ee;
  color: #27652c;
  font-size: 0.7rem;
}

.completeness {
  margin: 0;
  padding: 0.65rem 0.75rem;
  background: #fdf3e7;
  color: #8a5410;
  font-size: 0.7rem;
  line-height: 1.6;
}

.score-sheet {
  display: grid;
  gap: 0.6rem;
  min-width: 0;
}

.total {
  display: flex;
  justify-content: space-between;
  margin: 0;
  color: #53636f;
  font-size: 0.72rem;
}

.total strong {
  color: #1b4f8a;
  margin-left: .5rem;
  font-family: var(--font-data);
  font-size: 0.9rem;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  justify-content: flex-end;
}

.review-form button {
  min-height: 2.4rem;
  padding: 0.4rem 0.7rem;
  border-radius: 0.3rem;
  font-weight: 650;
}

.review-form .next-step {
  padding-inline: 0;
  margin-right: auto;
  border: 0;
  background: transparent;
  color: var(--color-primary, #1b4f8a);
  text-decoration: underline;
  text-underline-offset: .2rem;
}

.quiet {
  border: 1px solid #b8c4ce;
  background: white;
  color: #40515e;
}

.primary {
  border: 1px solid #1b4f8a;
  background: #1b4f8a;
  color: white;
}

/* 单栏读稿时让操作留在表尾，跳到评分或开始填写后再吸底。 */
@media (max-width: 999.98px) {
  .review-form--desk:not(:focus-within) .actions { position: static; }
}
@media (max-width: 999.98px) and (max-height: 480px) {
  .review-form--desk .actions { position: static; }
}
@media (max-width: 520px) {
  .review-form--desk .actions {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.35rem;padding:.5rem}
  .review-form--desk .actions button {padding-inline:.25rem}
  .review-form--desk .actions .next-step {grid-column:1/-1;min-height:1.75rem}
  .review-form--desk :is(input,textarea,select) {scroll-margin-bottom:8rem}
}

.review-form button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
</style>
