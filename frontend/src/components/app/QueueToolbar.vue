<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowDown, Refresh, Search } from '@element-plus/icons-vue'
import type { useTimeScope } from '@/composables/useTimeScope'
import TimeScopeSelect from './TimeScopeSelect.vue'

const props = defineProps<{
  title: string
  searchLabel: string
  placeholder: string
  refreshLabel: string
  busy: boolean
  timeScope: ReturnType<typeof useTimeScope>
  filterSummary?: string
}>()
const expanded = ref(false)
const summary = computed(() => [
  props.timeScope.scope.value === 'past_year' && !props.timeScope.meta.value?.from && '近一年创建',
  props.filterSummary,
].filter(Boolean).join(' · '))
defineEmits<{ refresh: [] }>()
const search = defineModel<string>({ required: true })
</script>

<template>
  <header class="work-tools queue-tools">
    <h1>{{ title }}</h1>
    <div class="filters" :class="{ foldable: $slots.filters, expanded }">
      <label>
        <Search aria-hidden="true" />
        <input v-model="search" type="search" :placeholder="placeholder" :aria-label="searchLabel" />
      </label>
      <button v-if="$slots.filters" type="button" data-filter-toggle :aria-expanded="expanded" @click="expanded = !expanded">
        筛选 <ArrowDown aria-hidden="true" />
      </button>
      <div class="secondary">
        <TimeScopeSelect compact :model-value="timeScope.scope.value" :meta="timeScope.meta.value"
          @update:model-value="timeScope.setScope" />
        <slot name="filters" />
      </div>
      <p v-if="$slots.filters && !expanded && summary" data-filter-summary>{{ summary }}</p>
    </div>
    <slot />
    <button type="button" class="refresh" :aria-label="refreshLabel" :title="refreshLabel"
      :disabled="busy" @click="$emit('refresh')">
      <Refresh aria-hidden="true" />
    </button>
  </header>
</template>

<style scoped>
/* 时间说明换行时，标题、筛选与右侧按钮仍共用第一行 */
.queue-tools { align-items:flex-start; }
.queue-tools h1 { line-height:var(--control-height); }
.filters { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:start; min-width:0; gap:.25rem .6rem; }
.secondary { display:contents; }
.foldable { grid-template-columns:minmax(0,1fr) auto auto; }
.filters :deep(.compact) { display:contents; }
.filters :deep(.compact p) { order:1; grid-column:1/-1; margin:0; max-width:none; }
label { position:relative; min-width:0; }
svg { width:1rem; height:1rem; flex:none; }
label svg { position:absolute; left:.75rem; top:calc((var(--control-height) - 1rem) / 2); pointer-events:none; color:var(--color-text-tertiary); }
.queue-tools input[type=search] { width:100%; padding-left:2.2rem; }
.queue-tools .refresh { display:grid; place-items:center; width:var(--control-height); padding:0; }
.refresh:enabled:hover { color:var(--color-primary); background:var(--color-primary-50); }
@media(min-width:821px) {
  label { width:clamp(14rem,23vw,20rem); }
}
@media(max-width:820px) {
  .filters { order:1; flex:1 1 100%; }
  .foldable { grid-template-columns:minmax(0,1fr) auto; gap:.5rem; }
  .foldable .secondary { grid-column:1/-1; display:flex; flex-wrap:wrap; gap:.5rem; }
  .foldable .secondary :deep(select) { flex:1; }
  .foldable :deep(.compact p) { order:1; flex-basis:100%; }
  .foldable:not(.expanded) .secondary { display:contents; }
  .foldable:not(.expanded) .secondary > :not(.compact), .foldable:not(.expanded) :deep(.compact select) { display:none; }
  .queue-tools { position:relative; }
  .queue-tools :deep(.column-preferences) { position:static; }
}
</style>
