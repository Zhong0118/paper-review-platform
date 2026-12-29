<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Location } from '@element-plus/icons-vue'
import type { Geography, GeographyUnit } from '@/api/dashboard'
import ProvinceMap from './ProvinceMap.vue'

const props = defineProps<{ data: Geography; presenting?: boolean }>()
const selected = defineModel<string>('selected', { required: true })
const school = defineModel<GeographyUnit>('school')
const side = defineModel<'sending' | 'receiving'>('side', { required: true })
const distribution = computed(() => props.data[side.value])
const sending = computed(() => side.value === 'sending')
const unit = computed(() => sending.value ? '篇' : '项')
const regions = computed(() => distribution.value.regions)
const current = computed(() => regions.value.find(r => r.province === selected.value) ?? regions.value[0])
const shown = computed(() => regions.value.reduce((sum, r) => sum + r.count, 0))
const units = computed(() => regions.value.reduce((sum, r) => sum + r.unit_count, 0))
const list = ref<HTMLElement>()
const schools = ref<HTMLElement>()
const canvas = ref<HTMLElement>()

function switchSide(value: 'receiving' | 'sending') {
  if (side.value === value) return
  side.value = value
  selected.value = ''
  school.value = undefined
}

function focusUnit(item: GeographyUnit) {
  school.value = school.value === item ? undefined : item
  canvas.value?.scrollIntoView?.({ block: 'nearest' })
}

function locate(province: string) {
  school.value = undefined
  selected.value = province
}

// Keep selections made on the map or in the other view visible within their lists.
function reveal(container?: HTMLElement) {
  const el = container?.querySelector<HTMLElement>('[aria-pressed=true]')
  if (!el || !container) return
  if (el.offsetTop < container.scrollTop || el.offsetTop + el.offsetHeight > container.scrollTop + container.clientHeight)
    container.scrollTop = el.offsetTop - (container.clientHeight - el.offsetHeight) / 2
}
watch([current, list], () => reveal(list.value), { flush: 'post' })
watch([school, schools], () => reveal(schools.value), { flush: 'post' })
</script>

<template>
  <section class="coverage" :class="{ presenting }" aria-label="省级地域分布">
    <header>
      <div class="switch" role="group" aria-label="统计对象">
        <button type="button" :aria-pressed="!sending" @click="switchSide('receiving')">接评单位</button>
        <button type="button" :aria-pressed="sending" @click="switchSide('sending')">送评单位</button>
      </div>
      <dl>
        <div><dt>{{ sending ? '送出论文' : '接评任务' }}</dt><dd>{{ distribution.total }} <small>{{ unit }}</small></dd></div>
        <div><dt>地图展示</dt><dd>{{ shown }} <small>{{ unit }}</small></dd></div>
        <div><dt>展示地区</dt><dd>{{ regions.length }} <small>个</small></dd></div>
        <div><dt>展示地区高校</dt><dd>{{ units }} <small>所</small></dd></div>
      </dl>
    </header>
    <div v-if="current" class="columns">
      <div ref="canvas" class="canvas">
        <ProvinceMap :key="side" :regions="regions" :selected="current.province" :unit="unit"
          v-model:school="school" @select="locate" />
      </div>
      <aside>
        <h2>地区分布 <small>按{{ sending ? '论文篇数' : '任务数' }}排序</small></h2>
        <div class="head"><span>省级地区</span><span>高校</span><span>{{ sending ? '篇数' : '任务' }}</span></div>
        <div :key="side" ref="list" class="ranking">
          <button v-for="r in regions" :key="r.province" type="button" :aria-pressed="r.province === current.province"
            @click="locate(r.province)">
            <span>{{ r.province }}</span>
            <span>{{ r.unit_count }}</span>
            <span><i aria-hidden="true" :style="{ width: r.count / regions[0]!.count * 100 + '%' }" />{{ r.count }}</span>
          </button>
        </div>
        <div :key="current.province" class="detail" aria-live="polite">
          <h2>{{ current.province }} <small>{{ current.unit_count }} 所高校 · {{ current.count }} {{ unit }}</small></h2>
          <ul v-if="current.units.length" :key="side" ref="schools" tabindex="0" :aria-label="current.province + '高校明细'">
            <li v-for="(item, index) in current.units" :key="index" :class="{ focused: school === item }">
              <button v-if="item.point" type="button" :aria-pressed="school === item"
                :aria-label="'定位' + item.name" @click="focusUnit(item)">
                <span>{{ item.name }}</span><span class="locate"><Location aria-hidden="true" />{{ school === item ? '已定位' : '定位' }}</span>
              </button>
              <template v-else><span>{{ item.name }}</span><small>仅省级</small></template>
              <span>{{ item.count }} {{ unit }}</span>
            </li>
          </ul>
          <p v-else>省内有高校接评专家不足 {{ data.minimum }} 名，仅显示地区汇总</p>
        </div>
      </aside>
    </div>
    <div v-else class="empty" role="status">
      <h2 v-if="!distribution.total">当前范围暂无{{ sending ? '送出论文' : '接评任务' }}</h2>
      <h2 v-else-if="distribution.withheld">接评样本较少，暂不显示地区明细</h2>
      <h2 v-else>当前范围内的{{ sending ? '送评学校' : '接评单位' }}均未匹配高校名录</h2>
      <p v-if="distribution.withheld">每个地区至少需要 {{ data.minimum }} 名不同专家，必要时合并隐藏其他地区</p>
      <p v-else-if="distribution.unmatched">{{ sending ? '请核对学校是否绑定启用的高校代码' : '请核对专家所在单位全称与启用的高校名录是否一致' }}</p>
      <p v-else>可切换统计对象或调整送出日期</p>
    </div>
    <footer>
      <span>按省份汇总 · 高校参考点不代表具体校区</span>
      <span v-if="distribution.unmatched || distribution.withheld">
        未展示
        <b v-if="distribution.unmatched">未匹配 {{ distribution.unmatched }} {{ unit }}</b>
        <b v-if="distribution.withheld">小样本保护 {{ distribution.withheld }} {{ unit }}</b>
      </span>
    </footer>
  </section>
</template>

<style scoped>
.coverage {
  --plot:clamp(26rem,calc(100dvh - 21.5rem),48rem);
  color:var(--color-text-body); font-size:.875rem; font-variant-numeric:tabular-nums;
  background:var(--color-bg); border:1px solid var(--color-border); border-radius:var(--radius-md);
}
.presenting { --plot:clamp(26rem,calc(100dvh - 17rem),68rem); font-size:clamp(1rem,1.12vw,1.4rem); }
header, dl, dl div, footer, .switch, h2, li { display:flex; align-items:center; gap:.7em; }
header { flex-wrap:wrap; padding:.9em 1.4em; border-bottom:1px solid var(--color-border); gap:clamp(1rem,4vw,4rem); }
.switch { border:1px solid var(--color-border); border-radius:var(--radius-sm); background:var(--color-fill); padding:2px; gap:0; }
button { cursor:pointer; }
.switch button { border-radius:var(--radius-xs); padding:.45em 1em; font-weight:550; transition:background-color var(--duration-fast),color var(--duration-fast); }
.switch [aria-pressed=true] { color:var(--color-text-inverse); background:var(--color-primary); }
button:hover:not([aria-pressed=true]) { background:var(--color-surface-hover); }
dl { flex:1; justify-content:flex-start; gap:0; }
dl div { align-items:baseline; gap:.6em; padding-inline:clamp(.75rem,2vw,2.25rem); border-left:1px solid var(--color-border); }
dl div:first-child { padding-left:0; border:0; }
dt, small, footer, .head, p { color:var(--color-text-secondary); font-weight:400; }
dd { color:var(--color-text-strong); font-size:1.55em; font-weight:600; }
small { font-size:.8em; }
dd small { font-size:.6em; }
.columns { display:grid; grid-template-columns:minmax(0,1fr) minmax(21rem,34%); padding:1em 1.4em; }
.canvas { height:var(--plot); min-width:0; padding-right:1.5em; }
aside { height:var(--plot); min-width:0; border-left:1px solid var(--color-border); padding-left:1.5em; display:flex; flex-direction:column; }
h2 { justify-content:space-between; color:var(--color-text-strong); font-size:1.15em; font-weight:600; margin:.35em 0 .7em; }
.head, .ranking button { display:grid; width:100%; align-items:center; grid-template-columns:minmax(0,1fr) 3.5rem 38%; padding:.65rem .8rem; text-align:right; }
.head { background:var(--color-surface-header); font-size:.92em; }
.ranking { position:relative; overflow-y:auto; max-height:52%; flex-shrink:0; }
.ranking button { border-bottom:1px solid var(--color-border); }
.ranking button:focus-visible { outline-offset:-2px; }
.ranking button span:first-child, .head span:first-child { text-align:left; }
.ranking button span:last-child { padding-left:1rem; display:grid; grid-template-columns:1fr 3em; align-items:center; }
i { background:var(--color-data-high); height:.5rem; border-radius:var(--radius-xs); }
.ranking [aria-pressed=true], li.focused { box-shadow:inset 2px 0 var(--color-primary); background:var(--color-surface-selected); color:var(--color-primary); font-weight:600; }
.detail { margin-top:1.25em; min-height:0; display:flex; flex-direction:column; }
ul { position:relative; overflow:auto; padding-bottom:.15em; }
li { padding:0 .8rem; min-height:2.8em; border-bottom:1px solid var(--color-border); }
li > span:first-child { flex:1; }
li button { display:flex; align-items:center; justify-content:space-between; text-align:left; gap:.5em; flex:1; min-height:2.7em; color:var(--color-primary); }
li button:focus-visible { outline-offset:-2px; }
.locate { display:flex; align-items:center; gap:.2em; font-size:.9em; }
.locate svg { width:1em; }
li small { white-space:nowrap; }
li span:last-child { white-space:nowrap; }
.empty { padding:4rem 1rem; text-align:center; }
.empty h2 { justify-content:center; }
footer { flex-wrap:wrap; justify-content:space-between; padding:.7rem 1.4em; border-top:1px solid var(--color-border); font-size:.9em; }
footer b { margin-left:.65em; font-weight:550; color:var(--color-text-strong); }
@media(max-width:1020px) {
  header { flex-wrap:wrap; gap:.5rem; }
  dl { flex-basis:100%; }
  .columns { grid-template-columns:minmax(0,1fr) 19rem; padding:1em; }
  aside { padding-left:1em; }
  .canvas { padding-right:1em; }
}
@media(max-width:810px) {
  header { padding:.6em .8em; }
  .columns { display:block; padding:.45em .8em; }
  .canvas { height:clamp(294px,76vw,29rem); padding:0; }
  aside { height:auto; border:0; border-top:1px solid var(--color-border); margin-top:.5rem; padding:.4rem 0 0; }
  h2 { margin:.25em 0 .4em; }
  .head { padding-block:.4rem; }
  .ranking { max-height:16rem; }
  ul { max-height:14rem; }
  dl { display:grid; grid-template-columns:repeat(4,auto); justify-content:space-between; gap:.5rem; }
  dl div { display:block; padding:0; border:0; }
  dt { font-size:.85em; }
  dd { font-size:1.3em; }
  .switch button { padding-block:.35em; }
}
</style>
