<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { Back, DataBoard } from '@element-plus/icons-vue'
import { platformGeography, type GeographyUnit, type StatisticsPeriod } from '@/api/dashboard'
import { useStatisticsQuery } from '@/composables/useStatisticsQuery'
import StatisticsToolbar from '@/components/app/StatisticsToolbar.vue'
import PresentationFrame from '@/components/app/PresentationFrame.vue'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'
import GeographyReport from '../components/GeographyReport.vue'

const auth = useAuthStore()
const toolbar = ref<InstanceType<typeof StatisticsToolbar>>()
const presenting = ref(false)
const { data, pending, failed, load } = useStatisticsQuery('platform_reviewer', platformGeography)
const side = ref<'receiving' | 'sending'>('receiving')
const selected = ref('')
const school = shallowRef<GeographyUnit>()
const router = useRouter()
const analysisPath = '/platform/statistics'
const back = ref(analysisPath)
const menu = computed(() => portalMenus('platform_reviewer', false).map(item =>
  item.path === analysisPath ? { ...item, path: back.value } : item))

function query(period?: StatisticsPeriod | null) {
  presenting.value = false
  selected.value = ''
  school.value = undefined
  // Both return links must work even if loading this date range fails.
  back.value = router.resolve({ path: analysisPath, query: { ...period } }).fullPath
  load(period)
}
</script>

<template>
  <PortalLayout :menu-items="menu" :active-path="back">
    <StatisticsToolbar :key="auth.sessionVersion" ref="toolbar" title="送审地图" sync-dates
      :pending="pending" :failed="failed" :as-of="data?.as_of"
      @query="query">
      <template #actions="{ changed }">
        <button v-if="changed" disabled type="button"><Back aria-hidden="true" />接评分析</button>
        <RouterLink v-else :to="back"><Back aria-hidden="true" />接评分析</RouterLink>
        <button type="button" :disabled="changed || !data?.sending.total" @click="presenting = true"><DataBoard aria-hidden="true" />数据大屏</button>
      </template>
      <p>按北京时间送出日统计当前有效轮次。送评按学校绑定的高校代码统计论文篇数，接评按评阅中和已交回的任务数统计。同一专家的多项任务分别计入。</p>
      <p v-if="data">地区取启用高校名录。专家当前单位须与名录唯一同名。接评不足 {{ data.minimum }} 位专家的地区不展示，必要时一并隐藏另一地区。省内任一高校未达到人数要求，则不列出该省高校明细。</p>
      <p>参考点来自 Wikidata 公开坐标，按高校代码、全称和省市范围核对。每校最多一个参考点，不能据此确定具体校区或专家位置。未收录坐标的高校仍计入省级统计。</p>
    </StatisticsToolbar>
    <template v-if="data">
      <p v-if="!data.sending.total" class="work-empty" role="status">
        当前范围暂无已送出论文
        <button v-if="data.start_date" type="button" @click="toolbar?.reset()">查看全部日期</button>
      </p>
      <template v-else>
        <GeographyReport v-model:side="side" v-model:selected="selected" v-model:school="school" :data="data" />
        <PresentationFrame v-if="presenting" title="送审地图" subtitle="平台内部"
          :as-of="data.as_of" :start-date="data.start_date" :end-date="data.end_date" @close="presenting = false">
          <GeographyReport v-model:side="side" v-model:selected="selected" v-model:school="school" :data="data" presenting />
        </PresentationFrame>
      </template>
    </template>
  </PortalLayout>
</template>

<style scoped>
.work-empty button { margin-left:.5rem; color:var(--color-primary); font-weight:550; cursor:pointer; }
.work-empty button:hover { text-decoration:underline; text-underline-offset:.25em; }
</style>
