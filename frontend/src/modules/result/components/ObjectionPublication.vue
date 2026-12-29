<script setup lang="ts">
defineProps<{ number?: number | null; current?: number | null }>()
</script>

<template>
  <span class="objection-publication">
    {{ number ? `针对第 ${number} 版` : '未记录版次' }}<strong v-if="number && current && number !== current">，当前结果为第 {{ current }} 版</strong>
  </span>
</template>

<style scoped>
.objection-publication { color:var(--color-text-secondary); font-size:.8125rem; font-weight:500; font-variant-numeric:tabular-nums; }
.objection-publication strong { color:var(--color-primary-active); font-weight:600; }
</style>
