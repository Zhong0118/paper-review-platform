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
.result-summary { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); }
.result-summary > div { padding:.875rem 1rem; border-right:1px solid var(--color-border); overflow-wrap:anywhere; }
.result-summary > div:last-child { border-right:0; }
span, strong { display:block; }
span { color:var(--color-text-secondary); font-size:.8125rem; }
strong { margin-top:.125rem; color:var(--color-text-strong); font-size:1.125rem; font-weight:600; line-height:1.6; }
[data-result-total] strong { color:var(--color-primary); font-size:1.75rem; font-variant-numeric:tabular-nums; line-height:1.3; }
.with-outcome { grid-template-columns:minmax(7rem,1fr) minmax(9rem,1.4fr) minmax(0,4fr); }
.with-outcome :slotted(.outcome) { align-content:center; border:0; background:none; }
@media(max-width:800px) {
  .with-outcome { grid-template-columns:2fr 3fr; }
  .with-outcome > div:nth-child(2) { border:0; }
  .with-outcome :slotted(.outcome) { grid-column:1/-1; border-top:1px solid var(--color-border); border-radius:0; }
}
@media(max-width:480px) {
  .result-summary:not(.with-outcome) > div { padding:.75rem .5rem; }
  .result-summary:not(.with-outcome) strong { font-size:1rem; text-wrap:balance; }
  .result-summary:not(.with-outcome) [data-result-total] strong { font-size:1.375rem; }
}
</style>
