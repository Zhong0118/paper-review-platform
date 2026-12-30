<script setup lang="ts">
defineProps<{ hit: boolean; reason?: string; availability?: boolean }>()
</script>

<template>
  <span v-if="hit" class="conflict conflict--hit">{{ availability ? '不可派' : '回避命中' }} · {{ reason }}</span>
  <span v-else class="conflict conflict--clear">{{ availability ? '可派' : '未命中回避' }}</span>
</template>

<style scoped>
.conflict { display:inline-block; padding:.0625rem .5rem; border:1px solid; border-radius:var(--radius-xs); font-size:.75rem; font-weight:550; line-height:1.25rem; }
.conflict--hit { border-color:var(--color-status-danger-border); background:var(--color-status-danger-bg); color:var(--color-status-danger-fg); }
.conflict--clear { border-color:var(--color-status-success-border); background:var(--color-status-success-bg); color:var(--color-status-success-fg); white-space:nowrap; }
</style>
