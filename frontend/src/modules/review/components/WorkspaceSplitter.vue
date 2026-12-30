<script setup lang="ts">
defineProps<{ reading?: boolean; submitted?: boolean }>()
</script>
<template>
  <div class="workspace-splitter" :class="{ reading, submitted }">
    <div class="document"><slot name="document" /></div>
    <aside><slot name="form" /></aside>
  </div>
</template>
<style scoped>
.workspace-splitter { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(20rem, .8fr); gap: 1rem; align-items: start; }
.workspace-splitter > * { min-width: 0; }
.workspace-splitter.submitted { grid-template-columns: minmax(0, 1fr); gap: .875rem; }
@media (min-width: 1000px) {
  .reading { grid-template-columns: minmax(0, 1.5fr) minmax(24rem, 1fr); }
  .reading .document { position: sticky; top: .75rem; height: calc(100dvh - 1.5rem); }
}
/* 设计 §5.7：移动端（≤1000px）双栏上下堆叠；桌面 ≥1000px 保持双栏 */
@media (max-width: 999.98px) { .workspace-splitter { grid-template-columns: minmax(0, 1fr); } }
</style>
