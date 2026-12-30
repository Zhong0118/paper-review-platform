<script setup lang="ts">
import { ref } from 'vue'
import { DataBoard, MapLocation } from '@element-plus/icons-vue'
import PresentationFrame from '@/components/app/PresentationFrame.vue'
import ExpertDistribution from '../components/ExpertDistribution.vue'
import { platformExpertStatistics } from '@/api/dashboard'
import { useStatisticsQuery } from '@/composables/useStatisticsQuery'
import StatisticsToolbar from '@/components/app/StatisticsToolbar.vue'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const toolbar = ref<InstanceType<typeof StatisticsToolbar>>()
const { data, pending, failed, load } = useStatisticsQuery('platform_reviewer', platformExpertStatistics)
const presenting = ref(false)
</script>

<template>
  <PortalLayout :menu-items="portalMenus('platform_reviewer', false)" active-path="/platform/statistics">
    <div class="statistics">
      <StatisticsToolbar :key="auth.sessionVersion" ref="toolbar" title="接评分析" :pending="pending" :failed="failed" :as-of="data?.as_of" sync-dates @query="period => { presenting = false; load(period) }">
        <template #actions="{ changed, period }">
          <button v-if="changed" type="button" disabled><MapLocation aria-hidden="true" />送审地图</button>
          <RouterLink v-else :to="{ path: '/platform/statistics/map', query: { ...period } }"><MapLocation aria-hidden="true" />送审地图</RouterLink>
          <button type="button" :disabled="changed || !data?.experts" @click="presenting = true"><DataBoard aria-hidden="true" />接评大屏</button>
        </template>
        <p>按学校确认送出的北京时间筛选，含起止两日。仅统计全平台有效轮次中评阅中或已交回的任务。同一专家接评多篇只计一人。</p>
        <p v-if="data">职称和导师级别取当前资料。单位全称与启用的官方高校名录唯一匹配时，才计入相应高校类型。少于 {{ data.minimum }} 人的类别与其他类别合并。</p>
      </StatisticsToolbar>
      <template v-if="data">
        <p v-if="!data.experts" role="status" class="work-empty">
          当前范围暂无接评专家
          <button v-if="data.start_date" type="button" @click="toolbar?.reset()">查看全部日期</button>
        </p>
        <ExpertDistribution v-else :data="data">
          <button v-if="data.start_date" type="button" @click="toolbar?.reset()">查看全部日期</button>
        </ExpertDistribution>
        <PresentationFrame v-if="presenting" title="接评分析" subtitle="平台内部" :as-of="data.as_of"
          :start-date="data.start_date" :end-date="data.end_date" @close="presenting = false">
          <ExpertDistribution class="projected" :data="data" />
        </PresentationFrame>
      </template>
    </div>
  </PortalLayout>
</template>

<style scoped>
.statistics { color:var(--color-text-body); font-size:.875rem; font-variant-numeric:tabular-nums; }
.work-empty button { margin-left:.5rem; color:var(--color-primary); font-weight:550; cursor:pointer; }
.work-empty button:hover { text-decoration:underline; text-underline-offset:.25em; }
</style>
