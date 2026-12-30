<script setup lang="ts">
import { rate, type totals } from '../reviewStatistics'

defineProps<{ total: ReturnType<typeof totals> }>()
const stages = [
  { key: 'waiting', label: '待派单', color: 'var(--color-data-idle)' },
  { key: 'invited', label: '邀请中', color: 'var(--color-data-low)' },
  { key: 'in_review', label: '评阅中', color: 'var(--color-data-mid)' },
  { key: 'submitted', label: '已交回', color: 'var(--color-data-high)' },
] as const
</script>

<template>
  <section aria-label="统计概览" class="overview">
    <dl>
      <div><dt>已送出</dt><dd>{{ total.sent }}<small>篇</small></dd></div>
      <div><dt>已交回</dt><dd>{{ total.submitted }}<small>交回率 {{ rate(total.submitted, total.sent) }}</small></dd></div>
      <div><dt>已发布</dt><dd>{{ total.published }}<small>篇</small></dd></div>
      <div><dt>通过率</dt><dd>{{ rate(total.passed, total.classified) }}
        <small v-if="total.classified">明确结论 {{ total.classified }} 篇，<wbr>通过 {{ total.passed }} 篇</small>
        <small v-else>暂无明确结论</small>
      </dd></div>
    </dl>
    <div class="bar" aria-hidden="true">
      <span v-for="stage in stages" :key="stage.key" :style="{ flex: total[stage.key], background: stage.color }" />
    </div>
    <ul aria-label="当前评审进度">
      <li v-for="stage in stages" :key="stage.key">
        <i :style="{ background: stage.color }" />{{ stage.label }} <b>{{ total[stage.key] }}</b>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.overview { margin:1rem 0 .8rem; padding:1.15rem 1.35rem 1rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); }
dl { display:grid; grid-template-columns: .85fr 1.15fr .85fr 1.15fr; }
dl div + div { padding-left:clamp(.8rem,2.5vw,3rem); border-left:1px solid var(--color-border); }
dt, small { color:var(--color-text-secondary); font-size:.8125rem; font-weight:400; }
dd { display:flex; align-items:baseline; gap:.15rem .65rem; flex-wrap:wrap; margin-top:.25rem; font-size:1.8rem; line-height:1.25; font-weight:600; color:var(--color-text-strong); }
dl div:last-child dd { color:var(--color-primary); }
.bar { display:flex; gap:2px; border-radius:var(--radius-xs); overflow:hidden; height:.625rem; margin:1.25rem 0 .8rem; }
ul { display:flex; gap:.5rem clamp(1rem, 3vw, 3rem); flex-wrap:wrap; }
li { display:flex; gap:.5rem; align-items:center; font-size:.8125rem; }
li b { color:var(--color-text-strong); font-weight:600; }
li i { width:.6rem; height:.6rem; border-radius:2px; }
@media(max-width:900px) {
  dl { grid-template-columns:repeat(4,1fr); }
  dd { font-size:1.5rem; }
  dd small { flex:1 0 100%; }
}
@media(max-width:650px) {
  .overview { margin:.75rem 0 .4rem; padding:1rem; }
  dl { grid-template-columns:repeat(2,1fr); gap:1rem 0; }
  dl div:nth-child(3) { padding-left:0; border:0; }
  dd { font-size:1.4rem; gap:.1rem .4rem; }
  dd small { flex:0 1 auto; font-size:.75rem; }
  dl div:last-child small { flex-basis:100%; }
  ul { display:grid; grid-template-columns:1fr 1fr; gap:.5rem; }
}
.projected { margin:0; background:var(--color-bg); }
@media(min-width:901px) {
  .projected { padding:.8em 1.25em; }
  .projected :is(dt,li) { font-size:.92em; }
  .projected dd { font-size:2em; }
  .projected small { font-size:.46em; }
  .projected .bar { height:.6em; margin:.75em 0 .5em; }
}
</style>
