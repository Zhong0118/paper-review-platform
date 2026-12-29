<script setup lang="ts">
import QueueToolbar from '@/components/app/QueueToolbar.vue'
import { useTimeScope } from '@/composables/useTimeScope'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import BlindRail from '@/components/app/BlindRail.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import { useScenarioService } from '@/demo/serviceProvider'
import { getPublishedResult, listSupervisedPublishedTheses, type PublicationInfo, type ReviewOutcome, type SupervisedPublishedThesis } from '@/api/results'
import { toAnonymousResult } from '@/api/adapters'
import type { DemoPublishedResult } from '@/demo/types'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'
import AnonymousResultTable from '../components/AnonymousResultTable.vue'
import ResultSummaryPanel from '../components/ResultSummaryPanel.vue'
import ReviewOutcomeNotice from '../components/ReviewOutcomeNotice.vue'
import StudentScoreDimensions, { publicationDimensions } from '../components/StudentScoreDimensions.vue'

const timeScope = useTimeScope()
const demoEnabled = import.meta.env.VITE_DEMO_MODE === 'true'
const service = demoEnabled ? useScenarioService() : null
const theses = ref<SupervisedPublishedThesis[]>([])
const thesisId = ref('')
const rows = ref<DemoPublishedResult[]>([])
const score = ref<number | null>(null)
const dimensions = ref<ReturnType<typeof publicationDimensions>>([])
const correctionPending = ref(false)
const publication = ref<Partial<PublicationInfo> | null>(null)
const outcome = ref<ReviewOutcome | null>(null)
const ruleVersion = ref('')
const conclusion = computed(() => rows.value[0]?.recommendation?.trim() || '未填写评审建议')
const loading = ref(true)
const error = ref('')
const search = ref('')
const visible = computed(() => {
  const term = search.value.trim().toLowerCase()
  return theses.value.filter(t => [t.student_name,t.title,t.id].join(' ').toLowerCase().includes(term))
})
const selected = computed(() => visible.value.find(t => t.id === thesisId.value))
let generation = 0

function clearResult() {
  thesisId.value = ''
  rows.value = []
  score.value = null
  dimensions.value = []
  publication.value = null
  outcome.value = null
  correctionPending.value = false
  ruleVersion.value = ''
  error.value = ''
}
watch(search, () => {
  if (!thesisId.value || selected.value) return
  generation++
  clearResult()
  loading.value = false
})

async function loadSelected(id: string) {
  if (!visible.value.some(t => t.id === id)) return
  const request = ++generation
  clearResult()
  thesisId.value = id
  loading.value = true
  try {
    const published = await getPublishedResult(id)
    if (request !== generation) return
    if (published.thesis_id !== id) throw new Error('结果与当前论文不匹配，请重新加载')
    score.value = published.total
    dimensions.value = publicationDimensions(published.rule_snapshot, published.items)
    publication.value = { publication_no: published.publication_no, published_at: published.published_at }
    outcome.value = published.outcome
    correctionPending.value = published.correction_pending
    ruleVersion.value = published.rule_snapshot.version
    rows.value = published.items.map(toAnonymousResult)
  } catch (err) {
    if (request === generation) error.value = err instanceof Error ? err.message : '结果加载失败，请重试。'
  } finally {
    if (request === generation) loading.value = false
  }
}

async function load(preferredId = '') {
  const request = ++generation
  theses.value = []
  clearResult()
  loading.value = true
  try {
    if (demoEnabled && service) {
      await service.loginAs('supervisor')
      const results = await service.listPublishedResults()
      if (request !== generation) return
      rows.value = results
      score.value = results[0]?.score ?? null
      return
    }
    const choices = await listSupervisedPublishedTheses(...timeScope.request())
    if (request !== generation) return
    theses.value = choices
    const next = visible.value.find(t => t.id === preferredId) ?? visible.value[0]
    if (next) await loadSelected(next.id)
  } catch (err) {
    if (request === generation) error.value = err instanceof Error ? err.message : '结果列表加载失败，请重试。'
  } finally {
    if (request === generation) loading.value = false
  }
}

function retry() {
  if (thesisId.value) void loadSelected(thesisId.value)
  else void load()
}
onMounted(() => load())
onBeforeUnmount(() => { generation++ })
watch([timeScope.scope, timeScope.identity], () => { if (!demoEnabled && useAuthStore().user) void load() })
</script>
<template>
  <PortalLayout :menu-items="demoEnabled ? portalMenus('supervisor', true) : []" active-path="/supervisor/results" :context-label="demoEnabled ? '导师端 · 海岳大学' : '导师端 · ' + (useAuthStore().user?.tenantCode ?? '本校')" :user-name="useAuthStore().user?.displayName ?? '赵文博教授'">
    <div class="result-page">
      <PageHeader v-if="demoEnabled" eyebrow="PAGE-013 · SUPERVISOR RESULT" title="学生评审结果" description="查看学校已发布的匿名评阅结论，用于指导学生后续修改。" />
      <BlindRail v-if="demoEnabled" audience="所指导学生的已发布匿名评阅结果" hidden-from="专家姓名、联系方式和其他学生信息" stage="结果查看" />
      <QueueToolbar v-else v-model="search" title="学生评审结果" search-label="搜索已发布论文"
        placeholder="姓名、题名、编号" :time-scope="timeScope" refresh-label="刷新学生结果"
        :busy="loading" @refresh="load(thesisId)" />
      <div class="results" :class="{ split: !demoEnabled && theses.length }">
        <section v-if="!demoEnabled && theses.length" class="choices" aria-label="已发布论文">
          <div class="list-title">已发布论文 · {{visible.length}} 篇</div>
          <p v-if="!visible.length" class="work-empty">没有匹配的论文 <button type="button" @click="search=''">清空搜索</button></p>
          <template v-else>
            <div class="picker">
              <span aria-hidden="true">{{selected ? selected.student_name+' · '+selected.title+' · '+selected.id.slice(0, 8) : '选择论文'}}</span>
              <select aria-label="选择学生论文" :value="thesisId" @change="loadSelected(($event.target as HTMLSelectElement).value)">
                <option value="" disabled>选择论文</option>
                <option v-for="t in visible" :key="t.id" :value="t.id">{{ t.student_name }} · {{ t.title }} · {{ t.id.slice(0, 8) }}</option>
              </select>
            </div>
            <table aria-label="学生与论文">
              <thead><tr><th>学生</th><th>论文题名</th></tr></thead>
              <tbody><tr v-for="t in visible" :key="t.id" :class="{current:thesisId===t.id}">
                <td>{{ t.student_name }}</td>
                <td><button type="button" :aria-pressed="thesisId===t.id" :data-supervised="t.id" @click="loadSelected(t.id)">{{ t.title }}<small :title="t.id">{{ t.id.slice(0, 8) }}</small></button></td>
              </tr></tbody>
            </table>
          </template>
        </section>
        <section class="publication" v-if="demoEnabled || selected || !theses.length || visible.length">
          <h2 class="selected" v-if="selected">{{ selected.student_name }} · {{ selected.title }} <small>{{ selected.id.slice(0, 8) }}</small></h2>
      <p v-if="loading" role="status">正在加载结果…</p>
      <section v-else-if="error" role="alert">
        <p>{{ error }}</p>
        <button data-action="retry-results" type="button" @click="retry">重新加载</button>
      </section>
      <p v-else-if="!demoEnabled && visible.length && !selected" class="work-empty">请选择一篇论文查看已发布结果</p>
      <template v-else-if="rows.length">
        <ResultSummaryPanel :average="score" :conclusion="conclusion" published>
          <template v-if="!demoEnabled && outcome" #default>
            <ReviewOutcomeNotice audience="supervisor" :outcome="outcome" :rule-version="ruleVersion"
              :publication="publication" :correction-pending="correctionPending" />
          </template>
        </ResultSummaryPanel>
        <AnonymousResultTable :rows="rows" :summarized="!demoEnabled" />
        <StudentScoreDimensions v-if="!demoEnabled" :dimensions="dimensions" />
      </template>
      <section v-else class="empty">
        <h2>{{ demoEnabled ? '结果尚未发布' : '暂无已发布结果' }}</h2>
        <p>所指导学生的结果经学校发布后将在此展示。</p>
      </section>
        </section>
      </div>
    </div>
  </PortalLayout>
</template>
<style scoped>
.result-page,.results,.publication {display:grid;align-content:start;gap:1rem;min-width:0;grid-template-columns:minmax(0,1fr)}
.split {grid-template-columns:minmax(17rem,30%) minmax(0,1fr);align-items:start}
.choices {background:white;border:1px solid var(--color-border);max-height:72vh;overflow:auto;border-radius:.4rem}
.list-title {padding:.85rem 1rem;color:#344960;font-weight:600;font-size:.9rem}
.picker {display:none}
.choices table {width:100%;font-size:.875rem;border-collapse:collapse;color:#30465d}
.choices th {background:#f4f7fa;position:sticky;top:0;text-align:left;font-size:.81rem;font-weight:500}
.choices td,.choices th {padding:.7rem .85rem;border-top:1px solid var(--color-border);overflow-wrap:anywhere}
.choices td:first-child {width:5.7rem}
.choices button {text-align:left;cursor:pointer;color:var(--color-primary)}
.choices small,.selected small {color:var(--color-text-secondary);font-family:var(--font-data);font-size:.81rem}
.choices small {display:block}
.choices tr:hover {background:#f8fbff}
.choices .current {background:#edf5ff;box-shadow:inset 3px 0 var(--color-primary)}
.publication h2 {font-size:1.1rem;overflow-wrap:anywhere}
@media(max-width:960px) {
  .split {grid-template-columns:minmax(0,1fr)}
  .choices table,.publication h2.selected {display:none}
  .picker {display:block;position:relative;padding:.65rem 2rem .65rem 1rem;border-top:1px solid var(--color-border);font-size:.9rem;overflow-wrap:anywhere;text-wrap:pretty}
  .picker::after {content:'';position:absolute;right:1rem;top:calc(50% - .3rem);width:.45rem;height:.45rem;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);pointer-events:none}
  .picker:focus-within {outline:2px solid var(--color-primary);outline-offset:-2px}
  .picker select {position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}
}
.empty { padding: 3rem; border: 1px dashed #cbd4dc; background: white; text-align: center; }
.empty h2 { font-family: var(--font-display); }
.empty p { color: #6c7983; font-size: .75rem; }
</style>
