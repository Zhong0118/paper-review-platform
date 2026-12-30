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
.analysis { margin:-.5rem 0; color:var(--color-text-body); font-size:.875rem; font-variant-numeric:tabular-nums; }
.overview, .checks, .selection, .signals { display:flex; align-items:center; flex-wrap:wrap; gap:.25rem .5rem; }
.overview { gap:.25rem 1rem; }
.checks { margin-left:auto; }
.analysis button { min-height:2rem; padding:.25rem .625rem; border:1px solid transparent; border-radius:var(--radius-xs); color:inherit; cursor:pointer; transition:background-color var(--duration-fast),border-color var(--duration-fast),color var(--duration-fast); }
.analysis button:disabled { color:var(--color-text-secondary); cursor:default; }
.analysis button:enabled:not([aria-pressed=true]):hover { background:var(--color-primary-50); color:var(--color-primary); }
.analysis b { font-weight:600; }
[data-quality-average] b { color:var(--color-text-strong); }

/* 琥珀色只表示评语有提示，蓝色实底只表示当前筛选。评分档位不用警示色 */
.checks [data-quality=flagged]:enabled:not([aria-pressed=true]) { border-color:var(--color-status-warning-border); background:var(--color-status-warning-bg); color:var(--color-status-warning-fg); font-weight:550; }
.checks [data-quality=flagged]:enabled:not([aria-pressed=true]):hover { border-color:currentColor; }
.analysis button[aria-pressed=true] { border-color:var(--color-primary); background:var(--color-primary); color:var(--color-text-inverse); }
.checks [aria-pressed=true]::before { content:''; display:inline-block; width:.35rem; height:.65rem; margin:0 .45rem .09rem 0; border:solid currentColor; border-width:0 1.5px 1.5px 0; transform:rotate(45deg); }

.analysis [data-quality-toggle] { padding-left:0; color:var(--color-primary); font-weight:600; }
.analysis [data-quality-toggle]:hover { background:none; color:var(--color-primary-active); }
[data-quality-toggle]::after { content:''; display:inline-block; width:.46rem; height:.46rem; margin:0 .15rem .18rem .65rem; border:solid currentColor; border-width:0 1.5px 1.5px 0; transform:rotate(45deg); transition:transform var(--duration-fast) var(--ease-standard); }
[data-quality-toggle][aria-expanded=true]::after { transform:translateY(.16rem) rotate(225deg); }

.breakdown { display:grid; grid-template-columns:2fr 3fr; gap:1.5rem; margin:.5rem 0; padding:1rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-surface-header); }
h2 { display:flex; align-items:baseline; flex-wrap:wrap; gap:.25rem .75rem; margin:0 0 .5rem; color:var(--color-text-strong); font-size:.875rem; font-weight:600; }
h2 span, p { color:var(--color-text-secondary); font-size:.8125rem; font-weight:400; }
p { margin:.625rem 0 0; line-height:1.6; }
.breakdown > div > button { display:grid; grid-template-columns:5em 1fr auto; align-items:center; gap:.75rem; width:100%; text-align:left; }
.track { height:.5rem; overflow:hidden; border-radius:var(--radius-xs); background:var(--color-border); }
.track span { display:block; height:100%; background:var(--color-primary); }
[aria-pressed=true] .track { background:var(--color-primary-active); }
[aria-pressed=true] .track span { background:var(--color-bg); }
.signals { gap:.5rem; }
.signals button { border-color:var(--color-border-strong); background:var(--color-bg); }
.selection { justify-content:space-between; margin:.375rem 0; padding:.125rem .5rem .125rem .75rem; border:1px solid var(--color-primary-border); border-radius:var(--radius-sm); background:var(--color-primary-50); color:var(--color-primary-active); }
.selection button { color:var(--color-primary); font-weight:550; }
.selection button:hover { text-decoration:underline; text-underline-offset:.25em; }
@media(max-width:760px) {
  .breakdown { grid-template-columns:minmax(0,1fr); gap:1rem; padding:.75rem; }
  .overview { gap:.25rem .75rem; }
  .checks { flex:1 0 100%; gap:.5rem; margin:0; }
  .checks button { flex:1; border-color:var(--color-border); }
  .analysis button { min-height:2.5rem; }
  [data-quality-average] { margin-left:auto; }
}
</style>
