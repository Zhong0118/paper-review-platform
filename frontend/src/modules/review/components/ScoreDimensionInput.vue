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
  grid-template-columns: clamp(4rem, 24%, 5rem) minmax(0, 1fr);
  gap: 0.45rem 0.75rem;
  margin: 0;
  padding: 0.6rem 0.75rem;
  border: 1px solid #e1e6ea;
  border-radius: 0.35rem;
  background: #fbfcfe;
}

.dimension:focus-within { border-color: var(--color-primary); }
.dimension__score, .dimension__evaluation, .dimension input, .dimension textarea { min-width: 0; }
.dimension legend {
  grid-column: 1 / -1;
  padding: 0 0.25rem;
  color: #344652;
  font-size: .875rem;
  font-weight: 700;
}

.dimension legend small {
  margin-left: 0.35rem;
  color: #596875;
  font-size: .75rem;
  font-weight: 400;
}

.dimension__score {
  display: grid;
  gap: 0.3rem;
}

.dimension__score-label,
.dimension__evaluation {
  display: grid;
  grid-template-rows: auto 1fr;
  gap: 0.25rem;
}

.dimension__score-label span,
.dimension__evaluation span {
  color: #53636f;
  font-size: .75rem;
}

.dimension input {
  width: 100%;
  padding: 0.5rem;
  border: 1px solid #cbd4dc;
  border-radius: 0.25rem;
  background: #fff;
  font-family: var(--font-data);
  text-align: right;
}

.dimension textarea {
  width: 100%;
  padding: 0.5rem;
  border: 1px solid #cbd4dc;
  border-radius: 0.25rem;
  background: #fff;
  resize: vertical;
  line-height: 1.6;
  font-size: .8125rem;
}

.dimension__guide {
  margin: 0;
  color: #7a8791;
  font-size: 0.66rem;
  line-height: 1.55;
}

.dimension__error {
  margin: 0;
  color: #b03232;
  font-size: .75rem;
}
</style>
