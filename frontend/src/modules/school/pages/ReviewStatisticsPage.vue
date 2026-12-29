<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { DataBoard } from '@element-plus/icons-vue'
import { schoolReviewStatistics } from '@/api/dashboard'
import { useStatisticsQuery } from '@/composables/useStatisticsQuery'
import PresentationFrame from '@/components/app/PresentationFrame.vue'
import StatisticsToolbar from '@/components/app/StatisticsToolbar.vue'
import PresentationBreakdown from '../components/PresentationBreakdown.vue'
import ResultAnalysis from '../components/ResultAnalysis.vue'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'
import { batchLabels } from '../batches'
import { totals, type Axis } from '../reviewStatistics'
import ReviewStatisticsOverview from '../components/ReviewStatisticsOverview.vue'
import ReviewStatisticsTable from '../components/ReviewStatisticsTable.vue'

const auth = useAuthStore()
const toolbar = ref<InstanceType<typeof StatisticsToolbar>>()
const selectedBatch = ref('')
const axis = ref<Axis | 'analysis'>('college')
const { data, pending, failed, load } = useStatisticsQuery('school_reviewer', schoolReviewStatistics)
type Batch = { id: string; code: string; name: string }
const batchOptions = ref(new Map<string, Batch>())
watch(data, snapshot => {
  if (!snapshot) return
  const options = new Map<string, Batch>()
  for (const { batch_id: id, batch_code: code, batch_name: name } of snapshot.rows) {
    options.set(id, { id, name, code })
  }
  // Include a filtered-out selection before disambiguating duplicate names.
  const selected = batchOptions.value.get(selectedBatch.value)
  if (selected && !options.has(selected.id)) options.set(selected.id, selected)
  batchOptions.value = options
})
const batches = computed(() => batchLabels(Array.from(batchOptions.value.values(), review_batch => ({ review_batch }))))
const rows = computed(() => (data.value?.rows ?? []).filter(row => !selectedBatch.value || row.batch_id === selectedBatch.value))
const total = computed(() => totals(rows.value))
const presenting = ref(false)

watch(() => auth.sessionVersion, () => {
  presenting.value = false
  selectedBatch.value = ''
  batchOptions.value.clear()
})
</script>

<template>
  <PortalLayout :menu-items="portalMenus('school_reviewer', false)" active-path="/school/statistics"
    :context-label="'学校端 · ' + (auth.user?.tenantCode ?? '本校')">
    <div class="statistics">
      <StatisticsToolbar ref="toolbar" :key="auth.sessionVersion" v-model:batch="selectedBatch"
        title="评审统计" :batches="batches" :pending="pending" :failed="failed" :as-of="data?.as_of" @query="load">
        <template #actions="{ changed }">
          <button type="button" aria-label="评审大屏" :disabled="changed || !total.sent" @click="presenting = true">
            <DataBoard aria-hidden="true" />评审大屏
          </button>
        </template>
        <p>按学校确认送出的北京时间筛选，含起止两日。每篇只看当前材料的最新轮次，排除取消和终止。这里显示当前进度，评审进度列表按论文创建时间筛选。</p>
        <p>按学生当前所属学院或送审时的一级学科、专业学位类别归组。已交回含已发布。通过率 = 通过 ÷（通过 + 修改后通过 + 不通过），没有明确结论时显示「—」。更正确认前沿用原发布。</p>
        <p>结果分析只统计正式发布。缺少有效总分的论文不参与均分和分数分布。分项仅计评分规则已识别、六项完整且合计与总分相符的论文。得分率按未舍入的分项均分除以该项满分计算。</p>
      </StatisticsToolbar>
      <template v-if="data">
        <p v-if="!total.sent" class="work-empty" role="status">
          当前范围暂无已送出论文
          <button v-if="selectedBatch || data.start_date" type="button" @click="toolbar?.reset()">查看全部</button>
        </p>
        <template v-else>
          <ReviewStatisticsOverview :total="total" />
          <div class="work-tabs" role="group" aria-label="统计分组">
            <button type="button" data-axis="college" :aria-pressed="axis === 'college'" @click="axis = 'college'">按学院</button>
            <button type="button" data-axis="discipline" :aria-pressed="axis === 'discipline'" @click="axis = 'discipline'">按学科</button>
            <button type="button" data-axis="analysis" :aria-pressed="axis === 'analysis'" @click="axis = 'analysis'">结果分析</button>
            <span v-if="axis !== 'analysis'" class="hint"><span class="unit">单位为篇 · </span>展开查看{{ axis === 'college' ? '学科' : '学院' }}明细</span>
          </div>
          <ResultAnalysis v-if="axis === 'analysis'" :analysis="data.analysis" :batch="selectedBatch" :total="total" />
          <ReviewStatisticsTable v-else :key="axis" :rows="rows" :axis="axis" />
          <p v-if="axis !== 'analysis' && total.published > total.classified" class="notice work-note warning">
            {{ total.published - total.classified }} 篇发布结果缺少明确结论，未计入通过率
          </p>
        </template>
      </template>
    </div>
    <PresentationFrame v-if="presenting && data" title="评审大屏" :subtitle="batches.get(selectedBatch) ?? '全部批次'"
      :as-of="data.as_of" :start-date="data.start_date" :end-date="data.end_date" @close="presenting = false">
      <div class="projection">
        <ReviewStatisticsOverview class="projected" :total="total" />
        <div class="board">
          <div class="comparison">
            <PresentationBreakdown :rows="rows" axis="college" />
            <PresentationBreakdown :rows="rows" axis="discipline" />
          </div>
          <ResultAnalysis projected :analysis="data.analysis" :batch="selectedBatch" :total="total" />
        </div>
      </div>
    </PresentationFrame>
  </PortalLayout>
</template>

<style scoped>
.statistics { color:var(--color-text-body); font-size:.875rem; font-variant-numeric:tabular-nums; }
.work-empty button { margin-left:.6rem; color:var(--color-primary); font-weight:550; cursor:pointer; }
.work-empty button:hover { text-decoration:underline; text-underline-offset:.25em; }
.notice { margin-top:.875rem; }
.work-tabs { margin-bottom:.65rem; }
.work-tabs span { margin-left:auto; color:var(--color-text-secondary); font-size:.8125rem; font-weight:400; }
.projection { display:grid; grid-template-columns:minmax(0,1fr); gap:1em; font-size:clamp(1rem,min(1.2vw,2.08vh),1.5rem); }
.board { background:var(--color-bg); border:1px solid var(--color-border); border-radius:var(--radius-md); padding:.8em clamp(.75em,1.5vw,1.25em); }
.comparison { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:2em; }
@media(min-width:981px) and (max-height:780px) {
  .projection { font-size:.95rem; gap:.75rem; }
  .board { padding-block:.55em; }
}
@media(max-width:980px) {
  .comparison { grid-template-columns:minmax(0,1fr); gap:1.25em; }
}
@media(max-width:650px) {
  .work-tabs .unit { display:none; }
  .work-tabs span { font-size:.75rem; }
}
@media(max-width:490px) {
  .work-tabs .hint { display:none; }
}
</style>
