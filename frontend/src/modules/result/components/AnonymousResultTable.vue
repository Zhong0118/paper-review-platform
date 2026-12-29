<script setup lang="ts">
import type { DemoPublishedResult } from '@/demo/types'
import { computed } from 'vue'
const props = defineProps<{ rows: DemoPublishedResult[]; summarized?: boolean }>()
const single = computed(() => props.summarized && props.rows.length === 1 ? props.rows[0] : null)
const hasTime = computed(() => props.rows.some(row => row.submittedAt))
function advice(row: DemoPublishedResult) {
  return row.revisionAdvice === null ? '该发布版本未收录修改建议' : row.revisionAdvice || '未填写'
}
</script>
<template>
  <section v-if="single" class="review-text" data-result-row aria-label="匿名评阅意见">
    <header><h2>评阅意见</h2><span>匿名专家 {{ single.expertAlias }}</span></header>
    <dl>
      <dt>总体评价</dt><dd>{{ single.comment || '未填写' }}</dd>
      <template v-if="single.issues !== undefined">
        <dt>主要问题</dt><dd>{{ single.issues || '未填写' }}</dd>
      </template>
      <template v-if="single.revisionAdvice !== undefined">
        <dt>修改建议</dt><dd>{{ advice(single) }}</dd>
      </template>
    </dl>
  </section>
  <div v-else class="result-table-wrap">
    <table class="result-table">
      <thead>
        <tr>
          <th>匿名专家序号</th>
          <th>分数</th>
          <th>专家建议</th>
          <th>获准公开的评语</th>
          <th v-if="hasTime">提交时间</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.expertAlias" data-result-row>
          <td>
            <strong>{{ row.expertAlias }}</strong>
          </td>
          <td>
            <b>{{ row.score }}</b>
          </td>
          <td>{{ row.recommendation }}</td>
          <td>
            <div>{{ row.comment }}</div>
            <div v-if="row.issues !== undefined"><strong>主要问题：</strong>{{ row.issues || '未填写' }}</div>
            <div v-if="row.revisionAdvice !== undefined"><strong>修改建议：</strong>{{ advice(row) }}</div>
          </td>
          <td v-if="hasTime">
            <time>{{ row.submittedAt }}</time>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
<style scoped>
.review-text { background:white; border:1px solid #dce3e9; border-radius:.4rem; }
.review-text header { display:flex; align-items:center; justify-content:space-between; gap:.5rem; padding:.75rem 1rem; border-bottom:1px solid #e3e8ec; }
.review-text h2 { font-size:1rem; font-weight:600; }
.review-text span { color:#52677f; font-size:.8125rem; }
.review-text dl { display:grid; grid-template-columns:auto minmax(0,1fr); gap:.75rem 1.25rem; padding:1rem; font-size:.93rem; line-height:1.75; }
.review-text dt { color:#344960; font-weight:550; }
.review-text dd { white-space:pre-wrap; overflow-wrap:anywhere; }
@media(max-width:640px) {
  .review-text dl { grid-template-columns:minmax(0,1fr); gap:.25rem; }
  .review-text dt:not(:first-child) { margin-top:.5rem; }
}
.result-table-wrap {
  overflow-x: auto;
  border: 1px solid #dce3e9;
  background: white;
}
.result-table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: .875rem;
  overflow-wrap: anywhere;
}
.result-table th {
  padding: 0.75rem;
  border-bottom: 1px solid #d9e1e7;
  background: #f4f6f8;
  color: #5d6b77;
  text-align: left;
}
.result-table th:nth-child(1), .result-table th:nth-child(3) { width: 8rem; }
.result-table th:nth-child(2) { width: 5rem; }
.result-table th:nth-child(5) { width: 11rem; }
.result-table td {
  padding: 0.85rem 0.75rem;
  border-bottom: 1px solid #e6eaed;
  color: #40505c;
  line-height: 1.6;
  vertical-align: top;
}
.result-table tr:last-child td {
  border-bottom: 0;
}
.result-table strong {
  color: #123d6b;
}
.result-table b {
  font-family: var(--font-data);
  font-size: 1.1rem;
}
.result-table time {
  color: #7b8791;
  font-family: var(--font-data);
  font-size: 0.67rem;
}
@media (max-width: 800px) {
  .result-table, .result-table tbody { display: block; }
  .result-table thead { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; }
  .result-table tr { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; padding: .875rem; gap: .5rem; }
  .result-table tr + tr { border-top: 1px solid var(--color-border); }
  .result-table td { padding: 0; border: 0; }
  .result-table td:nth-child(2)::after { content: ' 分'; }
  .result-table td:nth-child(3) { text-align: right; }
  .result-table td:nth-child(n+4) { grid-column: 1 / -1; }
}
</style>
