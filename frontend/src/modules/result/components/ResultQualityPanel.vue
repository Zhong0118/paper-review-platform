<script setup lang="ts">
import { computed, ref } from 'vue'
import type { SchoolResultChoice } from '@/api/results'
import { qualityFilters, qualitySummary, type QualityFilter } from '../quality'

const props = defineProps<{ items: SchoolResultChoice[]; active: QualityFilter; disabled: boolean }>()
const emit = defineEmits<{ filter: [key: QualityFilter] }>()
const expanded = defineModel<boolean>('expanded', { default: false })
const toggle = ref<HTMLButtonElement>()
const stats = computed(() => qualitySummary(props.items))
const counts = computed(() => stats.value.counts)
const bands = ['PASS', 'REVISION_REQUIRED', 'FAIL'] as const
const checks = ['flagged', 'clear', 'unchecked'] as const
const signals = ['privacy', 'conflict', 'topic', 'repeated', 'wording', 'short'] as const
const unclassified = computed(() => counts.value.all - bands.reduce((n, key) => n + counts.value[key], 0))

function select(key: QualityFilter) {
  emit('filter', props.active === key ? 'all' : key)
}
</script>

<template>
  <section class="analysis" aria-label="评审质量分析">
    <div class="overview">
      <button ref="toggle" type="button" data-quality-toggle :aria-expanded="expanded" aria-controls="quality-breakdown"
        @click="expanded = !expanded">质量分析</button>
      <span>{{ active === 'all' ? '共' : '筛选前' }} {{ counts.all }} 篇</span>
      <span data-quality-average>均分 <b>{{ stats.average?.toFixed(1) ?? '—' }}</b></span>
      <div class="checks" role="group" aria-label="评语检查">
        <button v-for="key in checks" :key="key" type="button" :data-quality="key" :aria-pressed="active === key"
          :disabled="disabled || (!counts[key] && active !== key)" @click="select(key)">
          {{ qualityFilters[key] }} <b>{{ counts[key] }}</b>
        </button>
      </div>
    </div>
    <div v-show="expanded" id="quality-breakdown" class="breakdown">
      <div>
        <h2>评分档位 <span>计分 {{ stats.scored }} 篇<template v-if="unclassified"> · 缺少档位 {{ unclassified }} 篇</template></span></h2>
        <button v-for="key in bands" :key="key" type="button" :data-quality="key" :aria-pressed="active === key"
          :disabled="disabled || (!counts[key] && active !== key)" @click="select(key)">
          {{ qualityFilters[key] }}
          <span class="track" aria-hidden="true"><span :style="{width: counts[key] / (counts.all || 1) * 100 + '%'}" /></span>
          <b>{{ counts[key] }} 篇</b>
        </button>
      </div>
      <div>
        <h2>评语提示 <span>同一篇可有多类提示</span></h2>
        <div class="signals">
          <button v-for="key in signals" :key="key" type="button" :data-quality="key" :aria-pressed="active === key"
            :disabled="disabled || (!counts[key] && active !== key)" @click="select(key)">
            {{ qualityFilters[key] }} <b>{{ counts[key] }}</b>
          </button>
        </div>
        <p>每篇只计当前有效结果，待确认更正仍按原结果统计。提示仅供核对。</p>
      </div>
    </div>
    <div v-if="active !== 'all'" class="selection">
      <span role="status">已筛选 · {{ qualityFilters[active] }} {{ counts[active] }} 篇</span>
      <button type="button" data-clear-quality :disabled="disabled" @click="select('all'); toggle?.focus()">清除质量筛选</button>
    </div>
  </section>
</template>

<style scoped>
.analysis {margin:-.55rem 0;color:#42576f;font-size:.875rem}
.overview,.checks,.selection,.signals {display:flex;align-items:center;flex-wrap:wrap;gap:.25rem .65rem}
.overview {gap:.25rem 1rem}
.checks {margin-left:auto}
.analysis button {min-height:2.25rem;border-radius:.35rem;padding:.25rem .55rem;color:inherit;cursor:pointer}
.analysis button:disabled {color:#677587;cursor:default}
.analysis button:enabled:not([aria-pressed=true]):hover,.selection {background:#edf5ff;color:var(--color-primary)}
.analysis button[aria-pressed=true] {background:var(--color-primary);color:white}
.analysis b {font-family:var(--font-data);font-weight:600}
.analysis [data-quality-toggle] {color:var(--color-primary);padding-left:0;font-weight:600}
[data-quality-toggle]::after {content:'';display:inline-block;width:.46rem;height:.46rem;margin:0 .15rem .18rem .65rem;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);transition:transform .15s ease}
[data-quality-toggle][aria-expanded=true]::after {transform:translateY(.16rem) rotate(225deg)}
.checks [data-quality=flagged]:enabled:not([aria-pressed=true]) {color:#87451d;font-weight:600}
.checks [aria-pressed=true]::before {content:'';display:inline-block;width:.35rem;height:.65rem;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);margin:0 .45rem .09rem 0}
.breakdown {display:grid;grid-template-columns:2fr 3fr;gap:1.5rem;margin:.4rem 0;padding:1rem;background:#f6f9fc;border:1px solid #dce4ee;border-radius:.5rem}
h2 {display:flex;align-items:baseline;gap:.8rem;flex-wrap:wrap;font-size:.9rem;font-weight:600;color:#192d43;margin:0 0 .4rem}
h2 span,p {font-size:.8rem;color:#506278;font-weight:400}
p {margin:.55rem 0 0}
.breakdown > div > button {display:grid;width:100%;grid-template-columns:5em 1fr auto;gap:.8rem;align-items:center;text-align:left}
.track {border-radius:2px;height:.45rem;overflow:hidden;background:#dfe7f0}
.track span {display:block;height:100%;background:#4276ae}
[aria-pressed=true] .track {background:#416c9b}
[aria-pressed=true] .track span {background:white}
.signals {gap:.5rem}
.signals button {background:white;border:1px solid #dce4ee}
.selection {justify-content:space-between;padding:0 .5rem 0 .75rem;margin:.35rem 0;border-radius:.35rem}
.selection button {font-weight:550}
@media(max-width:760px) {
  .breakdown {grid-template-columns:1fr;gap:.85rem;padding:.75rem}
  .overview {gap:.2rem .6rem}
  .checks {flex:1 0 100%;margin:0;gap:.2rem;justify-content:space-between}
  .analysis button {min-height:2.5rem}
  [data-quality-average] {margin-left:auto}
}
@media(prefers-reduced-motion:reduce) { [data-quality-toggle]::after {transition:none} }
</style>
