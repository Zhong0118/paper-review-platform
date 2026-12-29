<script setup lang="ts">
defineProps<{ average: number | null; conclusion: string; published?: boolean }>()
</script>

<template>
  <section class="result-summary" :class="{ 'with-outcome': $slots.default }" aria-label="评审结论">
    <div data-result-total>
      <span>综合总分</span>
      <strong>{{ average === null ? '—' : average.toFixed(1) }}</strong>
    </div>
    <div>
      <span>专家建议</span>
      <strong>{{ conclusion }}</strong>
    </div>
    <slot>
      <div>
        <span>发布状态</span>
        <strong>{{ published ? '已发布' : '待学校发布' }}</strong>
      </div>
    </slot>
  </section>
</template>

<style scoped>
.result-summary { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); border:1px solid #dce3e9; background:white; }
.result-summary > div { padding:1rem; border-right:1px solid #e3e8ec; overflow-wrap:anywhere; }
.result-summary > div:last-child { border-right:0; }
span, strong { display:block; }
span { color:#52677f; font-size:.8rem; }
strong { margin-top:.2rem; color:#263744; font-family:var(--font-display); font-size:1.15rem; }
[data-result-total] strong { color:var(--color-primary); font-family:var(--font-data); font-size:1.65rem; }
.with-outcome { grid-template-columns:minmax(7rem,1fr) minmax(9rem,1.4fr) minmax(0,4fr); border-radius:.4rem; overflow:hidden; }
.with-outcome > div { padding:.75rem 1rem; }
.with-outcome > div:nth-child(2) strong { font-family:var(--font-body); font-weight:600; }
.with-outcome :slotted(.outcome) { align-content:center; border:0; }
@media(max-width:800px) {
  .with-outcome { grid-template-columns:2fr 3fr; }
  .with-outcome > div:nth-child(2) { border:0; }
  .with-outcome :slotted(.outcome) { grid-column:1/-1; border-top:1px solid #dce3e9; }
}
@media(max-width:480px) {
  .result-summary:not(.with-outcome) > div { padding:.75rem .55rem; }
  .result-summary:not(.with-outcome) strong { font-size:1rem; text-wrap:balance; }
  .result-summary:not(.with-outcome) [data-result-total] strong { font-size:1.4rem; }
}
</style>
