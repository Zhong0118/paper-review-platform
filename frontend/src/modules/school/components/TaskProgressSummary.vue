<script setup lang="ts">
import type { Dashboard, StatusFilter } from '@/api/dashboard'
defineProps<{
  waiting?: number; reviewing?: number; completed?: number; overdue?: number
  data?: Dashboard | null; loading?: boolean; error?: string; live?: boolean
  active?: StatusFilter; allLabel?: string
  listCount?: number | null; listAsOf?: string; changed?: boolean; matches?: number
}>()
defineEmits<{ filter: [status: StatusFilter]; retry: [] }>()
const cards = [
  { key: 'waiting_theses', label: '待派论文', status: 'WAITING' },
  { key: 'invited_tasks', label: '邀请中任务', status: 'INVITED' },
  { key: 'in_review_tasks', label: '评阅中任务', status: 'IN_REVIEW' },
  { key: 'submitted_tasks', label: '已提交任务', status: 'SUBMITTED' },
] as const
const updated = (value: string) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
</script>

<template>
  <section v-if="!live" class="progress-summary" aria-label="评审任务统计">
    <div><span>待平台派单</span><strong>{{ waiting }}</strong></div>
    <div><span>评阅中</span><strong>{{ reviewing }}</strong></div>
    <div><span>已完成</span><strong>{{ completed }}</strong></div>
    <div><span>已逾期</span><strong>{{ overdue }}</strong></div>
  </section>
  <section v-else class="dashboard" aria-label="评审运营指标" :aria-busy="loading">
    <div class="work-tabs tabs">
      <button type="button" :aria-pressed="active==='ALL'" @click="$emit('filter','ALL')">
        {{ allLabel ?? '全部送出论文' }} <b v-if="active==='ALL' && listCount != null">{{ listCount }}</b>
      </button>
      <template v-if="data">
        <button v-for="card in cards" :key="card.key" type="button" :aria-pressed="active===card.status" :data-dashboard-card="card.key" @click="$emit('filter',card.status)">
          {{card.label}} <b>{{data.cards[card.key]}}</b>
        </button>
      </template>
      <span v-if="loading" role="status">正在加载指标…</span>
      <span v-else-if="error" role="alert">{{ error }} <button type="button" data-retry-dashboard @click="$emit('retry')">重试指标</button></span>
    </div>
    <details v-if="data" @keydown.esc="($event.currentTarget as HTMLDetailsElement).open = false">
      <summary>统计详情</summary>
      <div class="info">
        <div class="scope-note">
          <p>{{ data.time_scope === 'all' ? '全部论文' : '近一年创建的论文' }} · 统计更新于 {{ updated(data.as_of) }} 北京时间</p>
          <p v-if="listAsOf">列表更新于 {{ updated(listAsOf) }} 北京时间</p>
          <p>逾期任务：{{ data.cards.overdue_tasks == null ? '当前范围无已配置截止的活动任务，暂不统计' : data.cards.overdue_tasks+' 个（仅统计设有当前截止的任务）' }}</p>
          <slot />
        </div>
        <section v-if="data.published_score_bands" class="distribution" data-score-distribution aria-label="已发布论文评分分布">
          <h3>已发布论文 {{ data.published_count }} 篇</h3>
          <p>按有效发布统计，每篇计一次，更正后采用新分值</p>
          <div v-for="band in data.published_score_bands" :key="band.code" :data-score-band="band.code" class="band">
            <span>{{ band.code }} 分</span><meter min="0" :max="Math.max(data.published_count ?? 0, 1)" :value="band.count" :aria-label="`${band.code}分 ${band.count}篇`"/><strong>{{ band.count }} 篇</strong>
          </div>
          <p v-if="!data.published_count">当前范围暂无已发布论文</p>
        </section>
      </div>
    </details>
    <div v-if="changed || matches != null || data?.cards.overdue_tasks" role="status" class="list-note">
      <span v-if="changed">数据已更新 · 当前 {{ listCount }} {{ active === 'WAITING' ? '篇论文' : '个任务' }}</span>
      <span v-if="matches != null">匹配 {{ matches }} 篇论文</span>
      <span v-if="data?.cards.overdue_tasks" class="overdue">{{ matches != null || active !== 'ALL' ? '筛选前共 ' : '' }}{{ data.cards.overdue_tasks }} 个逾期任务</span>
    </div>
  </section>
</template>

<style scoped>
.progress-summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border: 1px solid #dce3e9; background: white; }
.progress-summary > div, .progress-summary > button { padding: .9rem 1rem; border: 0; border-right: 1px solid #e3e8ec; background: white; text-align: left; }
.progress-summary > :last-child { border-right: 0; }
.progress-summary span, .progress-summary strong { display: block; }
.progress-summary span, .scope-note, .distribution p, small { color: #687682; font-size: .75rem; }
.progress-summary strong { margin: .15rem 0; color: #263744; font-family: var(--font-data); font-size: 1.5rem; }
button { cursor: pointer; transition: transform .15s ease, background .15s ease; }
button:hover { background: #eff6ff; transform: translateY(-2px); }
button:active { transform: scale(.98); }
button:focus-visible { outline: 2px solid #1b4f8a; outline-offset: 2px; }
.distribution { border: 1px solid #dce3e9; background: white; padding: 1rem; animation: appear .18s ease; }
h3 { font-size: 1rem; margin: 0; }
.band { display: grid; grid-template-columns: 6rem 1fr 4rem; gap: 1rem; align-items: center; margin: .65rem 0; font-size: .8rem; }
meter { width: 100%; height: 1rem; }
meter::-webkit-meter-optimum-value { background: #2967a3; transition: width .2s ease; }
@keyframes appear { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
@media (max-width: 620px) { .progress-summary { grid-template-columns: repeat(2, 1fr); } }
@media (prefers-reduced-motion: reduce) { * { animation: none; transition: none; } }
.dashboard { position:relative; border-bottom:1px solid #dce4ee; }
.tabs { margin-right:6rem; border:0; }
.tabs button { white-space:nowrap; }
.tabs button:hover { transform:none; background:none; color:var(--color-primary); }
.list-note { display:flex; flex-wrap:wrap; gap:.25rem 1rem; padding:.5rem 0; color:#506278; font-size:.85rem; }
.overdue { font-size:.85rem; color:#955211; white-space:nowrap; }
details { color:#506278; font-size:.83rem; }
summary { cursor:pointer; position:absolute; right:0; top:.85rem; }
.info { padding-block:1rem; display:grid; grid-template-columns:minmax(16rem,2fr) 3fr; align-items:start; gap:1rem; }
.scope-note { font-size:.84rem; line-height:1.8; color:#506278; }
@media(max-width:900px) {
  .tabs { margin-right:0; display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:0; }
  .tabs button { font-size:.82rem; }
  .tabs b { margin-left:.15rem; padding-inline:.25rem; }
  .tabs > span { grid-column:1/-1; }
  .info { grid-template-columns:minmax(0,1fr); }
  summary { top:2.9rem; width:33.33%; text-align:center; line-height:2.9rem; }
}
@media(max-width:359px) {
  .tabs { grid-template-columns:repeat(2,minmax(0,1fr)); }
  summary { top:5.8rem; width:50%; }
}
</style>
