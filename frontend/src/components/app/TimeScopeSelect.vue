<script setup lang="ts">
import type { TimeScope, TimeScopeMeta } from '@/api/timeScope'
defineProps<{ modelValue: TimeScope; compact?: boolean; meta?: TimeScopeMeta | null; disabled?: boolean }>()
defineEmits<{ 'update:modelValue': [value: string] }>()
function date(value: string) { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date(value)) }
</script>
<template>
  <div v-if="compact" class="compact">
    <select aria-label="论文创建时间（北京时间）" :value="modelValue" :disabled="disabled" data-time-scope
      @change="$emit('update:modelValue', ($event.target as HTMLSelectElement).value)">
      <option value="all">全部时间</option><option value="past_year">近一年创建</option>
    </select>
    <p v-if="modelValue === 'past_year' && (meta?.from || meta?.earlierPending === undefined)" role="note">
      <span v-if="meta?.from">论文创建日从 {{ date(meta.from) }} 起（北京时间）。</span>
      <template v-if="meta?.earlierPending === undefined">较早建立论文的未结任务可能未显示，可切换全部。</template>
    </p>
  </div>
  <section v-else class="time-scope">
    <label>论文与评阅列表范围
      <select :value="modelValue" :disabled="disabled" data-time-scope @change="$emit('update:modelValue', ($event.target as HTMLSelectElement).value)">
        <option value="all">全部</option><option value="past_year">近一年</option>
      </select>
    </label>
    <p>日期依据：论文创建日（北京时间）。<template v-if="modelValue === 'past_year' && meta?.from">从 {{ date(meta.from) }} 00:00 至本次查询时间。</template></p>
    <p v-if="modelValue === 'past_year'" role="note">较早建立论文的未结任务可能未显示，可切换全部。</p>
  </section>
</template>
<style scoped>
.time-scope { display: grid; gap: .4rem; padding: .8rem 1rem; border: 1px solid var(--color-border); border-radius: var(--radius-md); background: var(--color-surface-header); }
label { display: flex; gap: .8rem; align-items: center; font-size: .875rem; }
select { padding: .35rem .7rem; border: 1px solid var(--color-border-strong); border-radius: var(--radius-sm); background: var(--color-bg); cursor: pointer; transition: border-color var(--duration-fast); }
select:enabled:hover { border-color: var(--color-border-hover); }
select:focus-visible { border-color: var(--color-focus); outline-offset: 0; }
select:disabled { opacity: .55; cursor: default; }
p { margin: 0; color: var(--color-text-secondary); font-size: .8125rem; font-variant-numeric: tabular-nums; }
.compact select { height: var(--control-height); font-size: .875rem; }
.compact p { max-width: 15rem; margin-top: .2rem; color: var(--color-warning); }
.compact p span { color: var(--color-text-secondary); }
</style>
