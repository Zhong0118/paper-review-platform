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
    <p v-if="error" class="work-note danger" role="alert">{{ error }}</p>
  </form>
</template>
<style scoped>
.clock { display:flex; flex-wrap:wrap; align-items:end; grid-column:1/-1; gap:.75rem; padding-top:.875rem; }
.clock label { display:grid; flex:0 1 10rem; gap:.375rem; min-width:0; color:var(--color-text-primary); font-size:.8125rem; font-weight:550; }
.clock input { min-width:0; height:var(--control-height); padding:0 .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); font-size:.875rem; font-weight:400; font-variant-numeric:tabular-nums; transition:border-color var(--duration-fast); }
.clock input:hover { border-color:var(--color-border-hover); }
.clock input:focus-visible { border-color:var(--color-focus); outline-offset:0; }
.clock input::placeholder { color:var(--color-text-tertiary); opacity:1; }
.clock button { height:var(--control-height); padding:0 .875rem; border-radius:var(--radius-sm); background:var(--color-primary); color:var(--color-text-inverse); font-weight:550; cursor:pointer; transition:background-color var(--duration-fast); }
.clock button:enabled:hover { background:var(--color-primary-hover); }
.clock button:disabled { opacity:.55; cursor:default; }
.clock small { line-height:var(--control-height); color:var(--color-text-secondary); font-size:.8125rem; }
.clock p { flex-basis:100%; }
@media(max-width:600px) {
  .clock label { flex:1 1 40%; }
  .clock :is(input,button) { height:2.5rem; }
  .clock small { flex:1 1 55%; align-self:center; line-height:1.5; }
}
</style>
