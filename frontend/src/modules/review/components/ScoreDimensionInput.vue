<script setup lang="ts">
import { computed } from 'vue'
import { scoreInputError, type ReviewDimensionKey } from '../scoring'

const props = defineProps<{
  dimensionKey: ReviewDimensionKey
  label: string
  max: number
  guide: string
  modelValue: number | null
  evaluation?: string
  locked: boolean
}>()
const emit = defineEmits<{
  'update:modelValue': [value: number | null]
  'update:evaluation': [value: string]
}>()

const guideId = computed(() => `dimension-guide-${props.dimensionKey}`)
const errorMessage = computed(() => props.modelValue == null ? '' : scoreInputError(props.modelValue, props.max))
function updateScore(event: Event) {
  const input = event.target as HTMLInputElement
  emit('update:modelValue', input.value === '' ? null : input.valueAsNumber)
}
</script>

<template>
  <fieldset class="dimension" data-dimension :data-dimension-key="dimensionKey">
    <legend>
      {{ label }} <small>满分 {{ max }}</small>
    </legend>
    <div class="dimension__score">
      <label class="dimension__score-label">
        <span>分值</span>
        <input
          type="number"
          min="0"
          step="1"
          required
          placeholder="待填"
          :aria-invalid="!!errorMessage"
          :max="max"
          :name="dimensionKey"
          :value="modelValue"
          :disabled="locked"
          :aria-describedby="guide ? guideId : undefined"
          @input="updateScore"
        />
      </label>
      <small v-if="modelValue === 0" class="dimension__zero">已评 0 分</small>
      <p v-if="errorMessage" class="dimension__error" data-score-error role="alert">
        {{ errorMessage }}
      </p>
    </div>
    <p v-if="guide" class="dimension__guide" :id="guideId" data-dimension-guide>{{ guide }}</p>
    <label class="dimension__evaluation">
      <span>评语（选填）</span>
      <textarea
        rows="2"
        :name="`evaluations.${dimensionKey}`"
        :value="evaluation ?? ''"
        :disabled="locked"
        :placeholder="locked ? '未填写' : undefined"
        @input="
          emit('update:evaluation', ($event.target as HTMLTextAreaElement).value)
        "
      />
    </label>
  </fieldset>
</template>

<style scoped>
.dimension {
  display: grid;
  min-width: 0;
  grid-template-columns: 5.5rem minmax(0, 1fr);
  align-items: start;
  align-content: start;
  gap: 0 .75rem;
  margin: 0;
  padding: .75rem 0;
  border: 0;
}
/* 浮动后的 legend 按普通格子排版，不压在分隔线上 */
.dimension legend {
  float: left;
  grid-column: 1 / -1;
  padding: 0 0 .375rem;
  color: var(--color-text-strong);
  font-size: .875rem;
  font-weight: 600;
  line-height: 1.5;
}
.dimension legend small {
  margin-left: .375rem;
  color: var(--color-text-secondary);
  font-size: .75rem;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}
.dimension__guide {
  grid-area: 2 / 1 / auto / -1;
  margin: 0;
  padding-bottom: .375rem;
  color: var(--color-text-secondary);
  font-size: .75rem;
  line-height: 1.55;
}
.dimension__score { display: grid; grid-area: 3 / 1; gap: .25rem; min-width: 0; }
.dimension__evaluation { grid-area: 3 / 2; min-width: 0; }
.dimension__score-label, .dimension__evaluation { display: grid; gap: .25rem; }
.dimension__score-label span, .dimension__evaluation span { color: var(--color-text-secondary); font-size: .75rem; }

.dimension :is(input, textarea) {
  width: 100%;
  min-width: 0;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text-primary);
  transition: border-color var(--duration-fast), background-color var(--duration-fast);
}
.dimension :is(input, textarea):enabled:hover { border-color: var(--color-border-hover); }
.dimension :is(input, textarea):enabled:focus-visible { border-style: solid; border-color: var(--color-focus); outline-offset: 0; }
.dimension :is(input, textarea)::placeholder { color: var(--color-text-tertiary); opacity: 1; font-weight: 400; }
/* 浅灰底上的提示文字用说明色，保持 4.5:1 */
.dimension :is(input, textarea:disabled)::placeholder { color: var(--color-text-secondary); }
.dimension input {
  height: 2.75rem;
  padding: 0 .75rem;
  appearance: textfield;
  font-size: 1.125rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-align: right;
}
.dimension input::-webkit-inner-spin-button { appearance: none; }
/* 未填为虚线框，主动填写的 0 与其他分值同为实线 */
.dimension input:placeholder-shown { border-style: dashed; border-color: var(--color-border-hover); background: var(--color-fill); font-size: .875rem; }
.dimension input[aria-invalid='true'] { border-color: var(--color-danger); }
.dimension textarea {
  min-height: 2.75rem;
  padding: .5rem .625rem;
  background: var(--color-paper);
  font-size: .875rem;
  line-height: 1.6;
  resize: vertical;
}
/* 只读内容仍要可读，不用禁用文字色 */
.dimension :is(input, textarea):disabled { border-color: var(--color-border); background: var(--color-fill); opacity: 1; }
.dimension__zero { color: var(--color-text-secondary); font-size: .75rem; text-align: right; }
.dimension__error { margin: 0; color: var(--color-danger); font-size: .75rem; line-height: 1.5; }
@media (max-width: 640px) {
  .dimension { grid-template-columns: 5rem minmax(0, 1fr); }
  .dimension textarea { font-size: 1rem; }
}
</style>
