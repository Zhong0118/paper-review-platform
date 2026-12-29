<script setup lang="ts">
import { ref, watch } from 'vue'
import { saveDeadlines, type ReviewBatch } from '@/api/schoolOperations'
const props = defineProps<{ batch: ReviewBatch }>()
const emit = defineEmits<{ saved: []; busy: [value: boolean] }>()
const accept = ref(''),
  review = ref(''),
  error = ref(''),
  busy = ref(false)
watch(
  () => props.batch,
  (b) => {
    accept.value = String(b.accept_days ?? '')
    review.value = String(b.review_days ?? '')
  },
  { immediate: true },
)
async function submit() {
  if (busy.value) return
  busy.value = true
  emit('busy', true)
  error.value = ''
  try {
    await saveDeadlines(
      props.batch.id,
      props.batch.version,
      accept.value === '' ? null : Number(accept.value),
      review.value === '' ? null : Number(review.value),
    )
    emit('saved')
  } catch {
    error.value = '未能保存期限，请刷新批次后重试。'
  } finally {
    busy.value = false
    emit('busy', false)
  }
}
</script>
<template>
  <form class="clock" data-batch-deadlines :inert="busy" @submit.prevent="submit">
    <label
      >接单自然日数<input
        v-model="accept"
        type="number"
        min="1"
        max="32767"
        step="1"
        placeholder="未配置"
    /></label>
    <label
      >评阅自然日数<input
        v-model="review"
        type="number"
        min="1"
        max="32767"
        step="1"
        placeholder="未配置"
    /></label>
    <button type="submit" :disabled="busy">{{ busy ? '正在保存…' : '保存期限' }}</button>
    <small>留空表示不限期。只影响后续派单，逾期仅标记。</small>
    <p v-if="error" role="alert">{{ error }}</p>
  </form>
</template>
<style scoped>
.clock {
  grid-column: 1/-1;
  display: flex;
  gap: 0.8rem;
  align-items: end;
  flex-wrap: wrap;
  padding-top: 0.8rem;
}
.clock label {
  display: grid;
  flex: 0 1 10rem;
  min-width: 0;
  gap: 0.25rem;
}
.clock input {
  min-width: 0;
  padding: .5rem .65rem;
  background: var(--color-bg);
  border: 1px solid var(--color-border);
  border-radius: .35rem;
}
.clock button {
  border-radius: .35rem;
  background: var(--color-primary);
  color: white;
  padding: .55rem .8rem;
  cursor: pointer;
}
.clock small {color:var(--color-text-secondary);align-self:center;font-size:.8125rem}
.clock p {color:#9a302b;margin:0}
@media(max-width:600px) {
  .clock label {flex:1 1 40%}
  .clock small {flex:1 1 55%}
}
</style>
