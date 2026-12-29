<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  ArrowLeft,
  ArrowRight,
  Document,
  DocumentChecked,
  Reading,
} from '@element-plus/icons-vue'
import type { ThesisFileRef } from '@/api/theses'
import ManuscriptControls from '@/components/app/ManuscriptControls.vue'
import ManuscriptPage from '@/components/app/ManuscriptPage.vue'

const props = defineProps<{ files: ThesisFileRef[] }>()
defineEmits<{ inspect: []; denied: [] }>()
const reader = ref<HTMLElement>()
const controls = ref<InstanceType<typeof ManuscriptControls>>()
const original = props.files.find((f) => f.purpose === 'original')
const anonymous = props.files.find((f) => f.purpose === 'anonymous')
const narrow = typeof matchMedia === 'function' ? matchMedia('(max-width: 1000px)') : null
type Mode = 'both' | 'original' | 'anonymous'
const canCompare = !!(original && anonymous)
const mode = ref<Mode>(
  canCompare && !narrow?.matches ? 'both' : anonymous ? 'anonymous' : 'original',
)
// On narrow screens defer the original until explicitly requested, then reuse it.
const showOriginal = ref(mode.value !== 'anonymous')
function resize(e: MediaQueryListEvent) {
  if (canCompare) choose(e.matches ? 'anonymous' : 'both')
}
narrow?.addEventListener('change', resize)
onBeforeUnmount(() => narrow?.removeEventListener('change', resize))
const left = ref<InstanceType<typeof ManuscriptPage>>(),
  right = ref<InstanceType<typeof ManuscriptPage>>()
const originalCount = ref(0),
  anonymousCount = ref(0)
const page = ref(1),
  zoom = ref(0),
  fitWidth = ref(false),
  linked = ref(true)
// 双稿调页后以匿名稿为基准，检测报告的物理页码始终不变。
const offset = ref(0)
const originalPage = computed(() =>
  mode.value === 'original' ? page.value : page.value + offset.value,
)
const anonymousPage = computed(() =>
  mode.value === 'original' ? page.value - offset.value : page.value,
)
const canAlign = computed(
  () => mode.value === 'both' && originalCount.value > 0 && page.value <= anonymousCount.value,
)
const hasOriginalPage = computed(
  () => originalPage.value >= 1 && originalPage.value <= originalCount.value,
)
const leftFit = ref(0),
  rightFit = ref(0)
const scale = computed(
  () =>
    zoom.value ||
    (mode.value === 'original' || page.value > anonymousCount.value
      ? leftFit.value
      : rightFit.value),
)
const focusPage = ref(1),
  term = ref('')
const count = computed(() =>
  mode.value === 'both' && !offset.value
    ? Math.max(originalCount.value, anonymousCount.value)
    : mode.value === 'original'
      ? originalCount.value
      : anonymousCount.value,
)
watch(offset, () => right.value?.sharePosition(), { flush: 'post' })
// 原稿没有对应页时会停在边界页。未在原稿翻页就切回，仍回到原先的匿名稿页。
let held: { anonymous: number; shown: number } | undefined
watch(count, (pages) => {
  if (!pages || mode.value === 'both' || page.value <= pages) return
  if (held?.shown === page.value) held.shown = pages
  page.value = pages
})
function align(e: Event) {
  const el = e.target as HTMLInputElement
  const n = el.valueAsNumber
  if (Number.isInteger(n) && n >= 1 && n <= originalCount.value) offset.value = n - page.value
  el.value = hasOriginalPage.value ? String(originalPage.value) : ''
}
function stepOriginal(step: number) {
  const n = Math.max(1, Math.min(originalCount.value, originalPage.value + step))
  offset.value = n - page.value
}
function choose(which: Mode) {
  if (which === mode.value) return
  const from = mode.value === 'original' ? left : right
  const current = held?.shown === page.value ? held.anonymous : anonymousPage.value
  const target = which === 'original' ? originalPage.value : current
  if (which !== 'anonymous') showOriginal.value = true
  mode.value = which
  page.value = Math.max(1, count.value ? Math.min(target, count.value) : target)
  held = which === 'original' ? { anonymous: current, shown: page.value } : undefined
  // 刚显示的一栏接续放大后的阅读位置，窄屏首次打开原稿也不回到页首。
  void nextTick(() => linked.value && from.value?.sharePosition())
}
const located = computed(
  () => mode.value !== 'original' && !!term.value && focusPage.value === anonymousPage.value,
)
function locate(target: number, text: string) {
  if (mode.value === 'original') choose('anonymous')
  term.value = text
  focusPage.value = page.value = target
  void nextTick(() => {
    if (typeof matchMedia === 'function' && matchMedia('(max-width:760px)').matches) {
      reader.value?.focus({ preventScroll: true })
      reader.value?.scrollIntoView?.({ block: 'start' })
    }
    right.value?.highlight()
  })
}
defineExpose({ locate })
</script>
<template>
  <div v-if="original || anonymous" class="reader" ref="reader" tabindex="-1">
    <div class="tools">
      <div class="mode">
        <button v-if="canCompare" :aria-pressed="mode === 'both'" @click="choose('both')">
          <Reading />双稿对照
        </button>
        <button v-if="anonymous" :aria-pressed="mode === 'anonymous'" @click="choose('anonymous')">
          匿名稿
        </button>
        <button v-if="original" :aria-pressed="mode === 'original'" @click="choose('original')">
          原稿
        </button>
      </div>
      <button class="jump" @click="$emit('inspect')">核验信息 ↓</button>
      <ManuscriptControls
        ref="controls"
        v-model:page="page"
        v-model:zoom="zoom"
        v-model:fit-width="fitWidth"
        :count="count"
        :scale="scale"
        :offset="mode === 'both' && !!offset"
        :hit="located"
        @focus-hit="right?.highlight()"
      />
      <label v-if="mode === 'both'">
        <input type="checkbox" v-model="linked" aria-label="同步滚动" />
        <span>同步<span>滚动</span></span>
      </label>
    </div>
    <div class="sheets" :class="{ paired: mode === 'both' }" @keydown="controls?.turnByKey($event)">
      <section v-if="original && showOriginal" v-show="mode !== 'anonymous'">
        <ManuscriptPage
          ref="left"
          @denied="$emit('denied')"
          label="原稿"
          description="仅校内核对"
          :source="original.file_id"
          :page="originalPage"
          :zoom="zoom"
          :fit-width="fitWidth"
          term=""
          @loaded="originalCount = $event"
          @fit="leftFit = $event"
          @scroll="(x, y) => linked && right?.sync(x, y)"
        >
          <Document aria-hidden="true" />
          <template v-if="canAlign" #page-info>
            <span class="align" title="单独调整原稿页码，翻页时保持两稿页差">
              <button v-if="offset" class="reset" @click="offset = 0">恢复同页</button>
              <button
                aria-label="仅原稿上一页"
                :disabled="originalPage <= 1"
                @click="stepOriginal(-1)"
              >
                <ArrowLeft />
              </button>
              <input
                type="number"
                aria-label="原稿对照页码"
                min="1"
                :max="originalCount"
                :value="hasOriginalPage ? originalPage : ''"
                placeholder="–"
                @change="align"
                @keydown.enter.prevent="align"
              />
              <span>/ {{ originalCount }}</span>
              <button
                aria-label="仅原稿下一页"
                :disabled="originalPage >= originalCount"
                @click="stepOriginal(1)"
              >
                <ArrowRight />
              </button>
            </span>
          </template>
        </ManuscriptPage>
      </section>
      <section v-if="anonymous" v-show="mode !== 'original'">
        <ManuscriptPage
          ref="right"
          @denied="$emit('denied')"
          label="匿名稿"
          description="专家评阅用"
          :source="anonymous.file_id"
          :page="anonymousPage"
          :zoom="zoom"
          :fit-width="fitWidth"
          :term="focusPage === anonymousPage ? term : ''"
          @loaded="anonymousCount = $event"
          @fit="rightFit = $event"
          @scroll="(x, y) => linked && left?.sync(x, y)"
          ><DocumentChecked aria-hidden="true"
        /></ManuscriptPage>
      </section>
    </div>
  </div>
  <p v-else class="empty">当前版本暂无可预览的论文材料</p>
</template>
<style scoped>
.reader,
.empty {
  min-width: 0;
  min-height: 0;
  background: var(--color-page);
}
.empty {
  padding: 3rem 1rem;
  text-align: center;
  font-size: 0.875rem;
  color: var(--color-text-secondary);
}
.reader {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
}
.tools,
.mode,
.align,
button,
label {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}
.tools {
  gap: 0.5rem 0.75rem;
  padding: 0.5rem 1.25rem;
  background: var(--color-bg);
  justify-content: space-between;
  border-bottom: 1px solid var(--color-border);
  font-size: 0.8125rem;
  color: var(--color-text-body);
  flex-wrap: wrap;
}
button {
  padding: 0.35rem 0.5rem;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition:
    color var(--duration-fast),
    background-color var(--duration-fast);
}
button:hover:not(:disabled) {
  color: var(--color-primary);
  background: var(--color-surface-selected);
}
button:disabled {
  color: var(--color-text-disabled);
  cursor: default;
}
.mode {
  padding: 3px;
  background: var(--color-status-neutral-bg);
  border-radius: var(--radius-sm);
  gap: 0;
}
.mode button {
  min-height: 1.75rem;
  padding-block: 0;
  border-radius: var(--radius-xs);
}
.mode button[aria-pressed='true'] {
  background: var(--color-bg);
  color: var(--color-primary);
  box-shadow: 0 0 0 1px var(--color-border-strong);
  font-weight: 550;
}
svg {
  width: 1rem;
  height: 1rem;
}
.align input {
  width: 3.2rem;
  text-align: center;
  padding: 0.22rem;
  appearance: textfield;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
}
.align input::-webkit-inner-spin-button {
  appearance: none;
}
.align {
  gap: 0.25rem;
  margin-left: auto;
  font-size: 0.8125rem;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-secondary);
  white-space: nowrap;
}
.align button {
  padding: 0.35rem;
}
.align input {
  width: 2.75rem;
  color: var(--color-text-primary);
  background: var(--color-bg);
}
.align .reset {
  color: var(--color-primary);
}
@container (max-width: 19rem) {
  .align span,
  .align button:not(.reset) {
    display: none;
  }
}
@container (max-width: 10rem) {
  .align .reset {
    padding-inline: 0;
  }
  .align input {
    width: 2.4rem;
  }
}
label {
  cursor: pointer;
  accent-color: var(--color-primary);
}
label input {
  width: 1rem;
  height: 1rem;
}
.sheets {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  column-gap: 1rem;
  padding: 0 1.25rem 1rem;
}
.paired {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.sheets section {
  display: grid;
  grid-row: 1 / -1;
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-rows: subgrid;
}
@media (max-width: 1100px) {
  .tools {
    gap: 0.5rem 0.35rem;
    padding: 0.5rem;
  }
  /* 命中处控件出现时仍在同一行，不因折行改变整页比例 */
  .tools label span span {
    display: none;
  }
  .tools button {
    padding-inline: 0.35rem;
  }
  .sheets {
    padding: 0 0.5rem 0.65rem;
    column-gap: 0.5rem;
  }
}
.jump {
  display: none;
}
@media (max-width: 760px) {
  .jump {
    display: flex;
    grid-column: 3;
    color: var(--color-primary);
    min-height: 2.5rem;
    font-weight: 550;
    margin-left: auto;
  }
  .mode button {
    min-height: 2.5rem;
  }
  .reader {
    height: 72dvh;
    min-height: 24rem;
  }
  .tools button {
    padding: 0.45rem 0.35rem;
  }
  .tools {
    display: grid;
    grid-template-columns: auto 1fr auto;
    gap: 0.25rem;
    align-content: start;
  }
  .tools label {
    grid-area: 1 / 2;
    justify-self: end;
  }
  .mode button:first-child svg {
    display: none;
  }
  .reader:has(.paired) {
    height: calc(70vw + 10rem);
    min-height: 21rem;
  }
}
@media (max-width: 365px) {
  .tools button {
    padding-inline: 0.25rem;
  }
}
</style>
