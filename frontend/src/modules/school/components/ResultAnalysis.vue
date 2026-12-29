<script setup lang="ts">
import { computed } from 'vue'
import type { BatchScores, ReviewCounts } from '@/api/dashboard'
import { combineScores, rate } from '../reviewStatistics'

const props = defineProps<{
  analysis: BatchScores[]
  batch: string
  total: ReviewCounts & { classified: number }
  projected?: boolean
}>()
const scores = computed(() => combineScores(props.analysis, props.batch))
const average = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })
</script>

<template>
  <p v-if="!total.published" class="work-empty" role="status">当前范围暂无正式发布的结果</p>
  <div v-else class="analysis" :class="{ projected }">
    <div>
      <section aria-label="评审结论">
        <header><h2>评审结论</h2><span>已发布 {{ total.published }} 篇</span></header>
        <dl>
          <div><dt>通过</dt><dd>{{ total.passed }}</dd></div>
          <div><dt>修改后通过</dt><dd>{{ total.revision_required }}</dd></div>
          <div><dt>不通过</dt><dd>{{ total.failed }}</dd></div>
        </dl>
        <p v-if="total.published > total.classified">{{ total.published - total.classified }} 篇缺少明确结论</p>
      </section>
      <section aria-label="总分分布">
        <header>
          <h2>总分分布</h2>
          <span v-if="scores.scored">均分 {{ average.format(scores.scoreSum / scores.scored) }} 分 · {{ scores.scored }} 篇</span>
        </header>
        <template v-if="scores.scored">
          <ul>
            <li v-for="band in scores.bands" :key="band.min">
              <span>{{ band.min }}–{{ band.max }} 分</span>
              <span class="bar" aria-hidden="true"><i :style="{ width: rate(band.count, scores.scored) }" /></span>
              <b>{{ band.count }} 篇</b>
              <span>{{ rate(band.count, scores.scored) }}</span>
            </li>
          </ul>
          <p v-if="scores.scored < total.published">{{ total.published - scores.scored }} 篇无有效总分，未计入分布和均分</p>
        </template>
        <p v-else>暂无有效总分</p>
      </section>
    </div>
    <section aria-label="分项得分">
      <header>
        <h2>分项得分</h2>
        <span>完整评分 {{ scores.complete }} / {{ total.published }} 篇</span>
      </header>
      <template v-if="scores.complete">
        <table aria-label="各分项平均得分与得分率">
          <thead><tr><th scope="col">评分项</th><th scope="col">均分 / 满分</th><th scope="col">得分率</th></tr></thead>
          <tbody>
            <tr v-for="item in scores.dimensions" :key="item.key">
              <th scope="row">{{ item.label }}</th>
              <td>{{ average.format(item.score_sum / scores.complete) }} <span>/ {{ item.max_score }}</span></td>
              <td>
                <div class="ratio">
                  <span class="bar" aria-hidden="true"><i :style="{ width: rate(item.score_sum, item.max_score * scores.complete) }" /></span>
                  <b>{{ rate(item.score_sum, item.max_score * scores.complete) }}</b>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="scores.complete < total.published">{{ total.published - scores.complete }} 篇的评分规则或分项无法核对，未计入分项统计</p>
      </template>
      <p v-else>暂无可核对的完整分项评分</p>
    </section>
  </div>
</template>

<style scoped>
.analysis { padding:1.25rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); display:grid; grid-template-columns:minmax(0, 2fr) minmax(0, 3fr); gap:clamp(1.5rem,3vw,3.5rem); }
header, dl, .ratio { display:flex; align-items:center; justify-content:space-between; gap:.4rem; }
h2 { font-weight:600; font-size:1rem; color:var(--color-text-strong); }
header span, dt, p, li span:last-child, td span { font-size:.8125rem; color:var(--color-text-secondary); }
dl { padding:1rem 0; border-bottom:1px solid var(--color-border); margin-bottom:1rem; }
dd { font-size:1.18rem; margin-top:.2rem; color:var(--color-text-strong); font-weight:600; }
ul, table, p { margin-top:.85rem; }
li { display:grid; align-items:center; grid-template-columns:4.8rem 1fr 3.2rem 3.4rem; gap:.45rem; min-height:2.18rem; text-align:right; }
li span:first-child, th:first-child { text-align:left; }
.bar { background:var(--color-data-track); height:.5rem; border-radius:var(--radius-xs); overflow:hidden; min-width:1rem; flex:1; }
.bar i { display:block; height:100%; background:var(--color-data-high); }
b { font-weight:550; }
table { width:100%; text-align:right; }
tr { border-bottom:1px solid var(--color-border); }
th, td { padding:.85rem .75rem; font-weight:400; }
thead { background:var(--color-surface-header); font-size:.8125rem; color:var(--color-text-secondary); }
tbody th { color:var(--color-text-strong); font-weight:500; }
td:last-child { width:40%; }
td b { color:var(--color-primary); min-width:3.6rem; }
.projected { grid-template-columns:minmax(0,1fr); gap:1.25em; padding:1em 0 0; border:0; border-radius:0; }
.projected h2 { font-size:1.1em; }
@media(min-width:981px) {
  .projected { grid-template-columns:minmax(0,2fr) minmax(0,3fr) minmax(0,4.5fr); gap:2em; }
  .projected > div { display:contents; }
  .projected :is(header span,dt,p,li span:last-child,td span,thead) { font-size:.9em; }
  .projected dl { display:block; margin:0; padding:0; border:0; }
  .projected dl div { display:flex; align-items:baseline; justify-content:space-between; padding:.8em 0; border-bottom:1px solid var(--color-border); }
  .projected dd { margin:0; font-size:1.25em; }
  .projected li { grid-template-columns:5.25em 1fr 3.15em 3.3em; min-height:2.7em; gap:.35em; }
  .projected li span:first-child { white-space:nowrap; }
  .projected table { margin-top:.6em; }
  .projected th, .projected td { padding:.35em .5em; }
  .projected td b { min-width:3.6em; }
}
@media(min-width:981px) and (max-height:780px) {
  .projected { padding-top:.6em; }
  .projected th, .projected td { padding-block:.24em; }
  .projected li { min-height:2.45em; }
}
@media(max-width:880px) {
  .analysis { grid-template-columns:minmax(0,1fr); }
}
@media(max-width:510px) {
  .analysis:not(.projected) { padding:.875rem; }
  th, td { padding:.7rem .25rem; }
  td:last-child { width:auto; }
  td .bar { display:none; }
  .ratio { justify-content:end; }
}
</style>
