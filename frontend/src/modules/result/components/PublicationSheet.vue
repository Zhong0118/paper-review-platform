<template>
  <article class="sheet">
    <header><slot name="title" /></header>
    <div class="body"><slot /></div>
  </article>
</template>

<style scoped>
/* 正式发布件：一张纸面，内部只用分隔线，不再套卡片 */
.sheet { container-type:inline-size; min-width:0; padding:clamp(1rem,2.5vw,2rem); border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-paper); color:var(--color-text-body); font-size:.875rem; }
header { margin-bottom:1.25rem; }
header :slotted(h2) { max-width:44rem; color:var(--color-text-strong); font-family:var(--font-display); font-size:1.5rem; font-weight:600; line-height:1.45; overflow-wrap:anywhere; text-wrap:balance; }
header :slotted(p) { margin-top:.375rem; color:var(--color-text-secondary); font-size:.8125rem; }
.body { --score-surface:var(--color-paper); --score-inset:0; display:grid; grid-template-columns:minmax(0,1fr); gap:1.5rem; }

.body :slotted(.result-summary) { border-width:1px 0; border-radius:0; background:none; }
.body :slotted(:is(.review-text,.score-dimensions,.result-table-wrap)) { border:0; border-radius:0; background:none; }
.body :deep(:is(.review-text,.score-dimensions) > header) { padding:0 0 .625rem; }
.body :deep(.result-summary > div:first-child) { padding-left:0; }
.body :deep(.review-text dl) { padding:1rem 0 0; }

@container (min-width:58rem) {
  .body { grid-template-columns:minmax(0,1fr) 17rem; column-gap:3rem; }
  .body :slotted(.result-summary) { grid-column:1/-1; }
  .body :slotted(.score-dimensions) { align-self:start; }
}
@media(max-width:800px) {
  .body :deep(.result-summary > .outcome) { padding-inline:0; }
}
@media(max-width:640px) {
  header { margin-bottom:1rem; }
  header :slotted(h2) { font-size:1.25rem; }
  .body { gap:1.25rem; }
}
</style>
