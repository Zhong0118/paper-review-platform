<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { Aim, Minus, Plus } from '@element-plus/icons-vue'
import type { GeographyRegion, GeographyUnit } from '@/api/dashboard'
import paths from './provincePaths.json'
import license from './provincePaths.LICENSE.txt?raw'

const props = defineProps<{
  regions: GeographyRegion[]
  selected: string
  unit: string
}>()
const emit = defineEmits<{ select: [province: string] }>()
const school = defineModel<GeographyUnit>('school')
const layer = useId()
const counts = computed(() => new Map(props.regions.map(r => [r.province, r.count])))
const peak = computed(() => Math.max(1, ...counts.value.values()))
const active = computed(() => paths.find(p => p.name === props.selected && counts.value.has(p.name)))

// Match the spherical Albers projection, scale and origin of provincePaths.json.
// The inset and manually placed province labels are not geographic coordinates.
const rad = Math.PI / 180
const n = (Math.sin(25 * rad) + Math.sin(47 * rad)) / 2
const c = Math.cos(25 * rad) ** 2 + 2 * n * Math.sin(25 * rad)
const dots = computed(() => {
  const units = props.regions.find(r => r.province === props.selected)?.units ?? []
  return units.flatMap(item => {
    if (!item.point) return []
    const angle = n * (item.point.longitude - 105) * rad
    const radius = 1268.915 * Math.sqrt(c - 2 * n * Math.sin(item.point.latitude * rad)) / n
    return [{ item, x: 541.6 + radius * Math.sin(angle), y: radius * Math.cos(angle) - 1313.43 }]
  })
})
const focused = computed(() => dots.value.find(dot => dot.item === school.value))

function shade(count = 0) {
  if (!count) return 'var(--color-map-empty)'
  return `color-mix(in srgb, var(--color-data-high) ${Math.round(100 * count / peak.value)}%, var(--color-data-low))`
}

const width = 1080, height = 844
const zoom = ref(1)
const cx = ref(width / 2), cy = ref(height / 2)
const viewBox = computed(() => {
  const w = width / zoom.value, h = height / zoom.value
  return [cx.value - w / 2, cy.value - h / 2, w, h].join(' ')
})

function center(x: number, y: number) {
  const dx = width / zoom.value / 2, dy = height / zoom.value / 2
  cx.value = Math.min(width - dx, Math.max(dx, x))
  cy.value = Math.min(height - dy, Math.max(dy, y))
}

function locate() {
  const target = focused.value ?? active.value
  center(target ? target.x + 22 : width / 2, target?.y ?? height / 2)
}

watch([focused, active], ([point], [previous]) => {
  if (point) zoom.value = 4
  else if (previous) zoom.value = 1
  locate()
}, { immediate: true })

function scale(next: number) {
  const initial = zoom.value === 1
  zoom.value = Math.min(8, Math.max(1, next))
  if (zoom.value === 1) school.value = undefined
  if (initial) locate()
  else center(cx.value, cy.value)
}

let drag: { id: number; x: number; y: number; left: number; top: number; ratio: number } | undefined
let moved = false

function start(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary) return
  moved = false
  const ratio = (event.currentTarget as SVGSVGElement).getScreenCTM()?.a
  if (zoom.value === 1 || !ratio) return
  const target = event.target as Element
  target.setPointerCapture(event.pointerId)
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: cx.value, top: cy.value, ratio }
}

function pan(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return
  const x = event.clientX - drag.x, y = event.clientY - drag.y
  if (!moved && Math.hypot(x, y) < 4) return
  moved = true
  center(drag.left - x / drag.ratio, drag.top - y / drag.ratio)
}

function choose(event: MouseEvent) {
  if (moved) return
  const index = (event.target as Element).closest('[data-dot]')?.getAttribute('data-dot')
  if (index != null) {
    school.value = dots.value[Number(index)]?.item
    return
  }
  const name = (event.target as Element).closest('[data-province]')?.getAttribute('data-province')
  if (name && counts.value.has(name)) emit('select', name)
}

function step(direction: number) {
  const rows = props.regions
  const index = rows.findIndex(r => r.province === props.selected)
  const next = index < 0 ? rows.at(direction > 0 ? 0 : -1) : rows[(index + direction + rows.length) % rows.length]
  if (next) emit('select', next.province)
}
</script>

<template>
  <div class="map">
    <div v-if="active" class="readout" role="status">
      {{ focused?.item.name ?? active.name }} <strong>{{ focused?.item.count ?? counts.get(active.name) }}</strong> {{ unit }}
      <span v-if="focused"> · 高校参考点</span>
    </div>
    <svg class="plot" :class="{ zoomed: zoom > 1 }" :style="{ '--zoom': zoom }" :viewBox="viewBox" role="group"
      aria-label="中国省级分布，按左右方向键切换地区，放大后可拖动" :tabindex="regions.length ? 0 : -1"
      @keydown.left.prevent="step(-1)" @keydown.right.prevent="step(1)"
      @pointerdown="start" @pointermove="pan" @pointerup="drag = undefined" @pointercancel="drag = undefined"
      @click="choose">
      <metadata>{{ license }}</metadata>
      <!-- Clip the mainland view at the island of Hainan. The inset below
           reuses the full layer, including every South China Sea feature. -->
      <svg width="1080" height="844" overflow="hidden">
        <g transform="translate(22 0)" aria-hidden="true">
          <g :id="layer">
            <path v-for="p in paths" :key="p.name" :data-province="p.name" :d="p.path"
              :class="{ available: counts.has(p.name) }" :fill="shade(counts.get(p.name))"
              transform="scale(.1)" stroke="var(--color-map-edge)" stroke-width="1" vector-effect="non-scaling-stroke">
              <title v-if="p.name">{{ p.name }} · {{ counts.has(p.name) ? counts.get(p.name) + unit : '未展示' }}</title>
            </path>
          </g>
          <path v-if="active" :d="active.path" transform="scale(.1)" class="region-outline" vector-effect="non-scaling-stroke" />
          <g v-for="p in paths" :key="p.name" :data-province="p.name"
            :class="{ available: counts.has(p.name), selected: p === active }">
            <path v-if="p.line" :d="p.line" fill="none" stroke="var(--color-text-secondary)" stroke-width="1" vector-effect="non-scaling-stroke" />
            <text :x="p.x" :y="p.y" dy=".35em" text-anchor="middle">{{ p.label }}</text>
          </g>
          <g v-if="zoom > 1">
            <g v-for="(dot, index) in dots" :key="index" :data-dot="index" class="available"
              :transform="`translate(${dot.x} ${dot.y}) scale(${1 / zoom})`">
              <title>{{ dot.item.name }} · {{ dot.item.count }} {{ unit }}</title>
              <circle r="14" fill="transparent" />
              <circle class="dot" r="8" />
            </g>
          </g>
          <g v-if="focused" :transform="`translate(${focused.x} ${focused.y}) scale(${1 / zoom})`" pointer-events="none">
            <circle class="halo" r="24" />
            <circle class="dot" r="13" />
          </g>
        </g>
        <g v-if="zoom === 1" pointer-events="none" aria-hidden="true">
          <rect x="935" y="617" width="134" height="218" stroke="var(--color-map-edge)" fill="none" />
          <svg x="935" y="617" width="134" height="218" viewBox="601 636 315 517" overflow="hidden">
            <use :href="'#' + layer" />
          </svg>
        </g>
      </svg>
    </svg>
    <footer>
      <div class="legend">
        <template v-if="regions.length">
          <span v-if="peak > 1">1</span>
          <i :style="{ background: peak > 1 ? 'linear-gradient(to right,' + shade(1) + ',' + shade(peak) + ')' : shade(1) }" />
          {{ peak }} {{ unit }}
        </template>
        <i class="blank" /> 未展示
      </div>
      <div class="controls">
        <button type="button" title="放大地图" aria-label="放大地图" :disabled="zoom === 8" @click="scale(zoom * 2)"><Plus /></button>
        <button type="button" title="缩小地图" aria-label="缩小地图" :disabled="zoom === 1" @click="scale(zoom / 2)"><Minus /></button>
        <button type="button" title="复位地图" aria-label="复位地图" @click="scale(1)"><Aim /></button>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.map {
  width:100%; height:100%; position:relative; container-type:inline-size;
  display:grid; grid-template-rows:minmax(0,1fr) auto; gap:.25rem;
  color:var(--color-text-secondary); font-variant-numeric:tabular-nums;
}
.plot { width:100%; height:100%; user-select:none; stroke-linejoin:round; }
.zoomed { touch-action:none; cursor:grab; }
.zoomed:active { cursor:grabbing; }
.available { cursor:pointer; }
path.available:hover { stroke:var(--color-map-point); stroke-width:2; }
.region-outline { fill:none; stroke:var(--color-map-point); stroke-width:2.5; pointer-events:none; }
text { font-size:24px; fill:var(--color-text-secondary); stroke:var(--color-bg); stroke-width:3px; paint-order:stroke; }
.available text { font-weight:600; fill:var(--color-text-strong); stroke-width:5px; }
.selected text { text-decoration:underline; }
.zoomed text { font-size:calc(34px / var(--zoom)); stroke-width:calc(5px / var(--zoom)); }
/* 未选为空心点，选中为实心点加光环，不只靠颜色区分 */
.dot { fill:var(--color-bg); stroke:var(--color-map-point); stroke-width:4; }
[data-dot]:hover .dot { fill:var(--color-primary-soft); }
.halo { fill:var(--color-bg); fill-opacity:.55; stroke:var(--color-map-point); stroke-width:3; }
.halo + .dot { fill:var(--color-map-point); stroke:var(--color-bg); }
.readout { position:absolute; left:0; top:0; padding:.15rem .5rem; border-radius:var(--radius-sm);
  color:var(--color-text-strong); background:var(--color-bg); font-size:.875rem; pointer-events:none; }
.readout strong { margin:0 .15rem; font-size:1.25rem; }
.readout span { font-size:.9em; color:var(--color-text-secondary); }
footer, .legend, .controls { display:flex; align-items:center; }
footer { justify-content:space-between; gap:.5rem; flex-wrap:wrap; }
.legend { gap:.375rem; font-size:.8125rem; }
.legend i { width:clamp(2rem,10cqw,5rem); height:.75rem; border-radius:2px; }
.legend .blank { width:.75rem; border:1px solid var(--color-map-edge); background:var(--color-map-empty); }
.legend i + .blank { margin-left:.5rem; }
.controls { gap:.25rem; }
button { width:var(--control-height); height:var(--control-height); display:grid; place-items:center; border:1px solid var(--color-border-strong);
  border-radius:var(--radius-sm); background:var(--color-bg); color:var(--color-primary); cursor:pointer; transition:background-color var(--duration-fast),border-color var(--duration-fast); }
button svg { width:1rem; }
button:hover:enabled { border-color:var(--color-border-hover); background:var(--color-surface-hover); }
button:disabled { color:var(--color-text-disabled); cursor:default; }
@container (max-width:540px) {
  .plot:not(.zoomed) g[data-province]:not(.available) { display:none; }
  .plot:not(.zoomed) text { font-size:35px; }
  .legend { font-size:.75rem; gap:.25rem; }
  .readout { font-size:.8rem; padding:0; }
  .readout strong { font-size:1rem; }
}
</style>
