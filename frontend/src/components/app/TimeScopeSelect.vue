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
.time-scope { display: grid; gap: .4rem; padding: .8rem 1rem; background: #f4f7fa; border: 1px solid #dce3e9; }
label { display: flex; gap: .8rem; align-items: center; font-size: .85rem; } select { padding: .35rem .7rem; } p { margin: 0; font-size: .75rem; color: #53636f; }
.compact select { border:1px solid #cfd9e5; height:2.35rem; border-radius:.4rem; background:white; font-size:.875rem; cursor:pointer; }
.compact p { max-width:15rem; margin-top:.2rem; color:#865219; }
.compact p span { color:#53636f; }
</style>
