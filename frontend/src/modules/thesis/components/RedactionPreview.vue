<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { apiErrorCode, apiStatus, isAccessDenied } from '@/api/errors'
import { applyPdfTransform, cancelPdfTransform, generateRedaction, type PdfTransform, type RedactionSelection } from '@/api/pdfTransforms'
import ManuscriptControls from '@/components/app/ManuscriptControls.vue'
import ManuscriptPage from '@/components/app/ManuscriptPage.vue'

const props = defineProps<{
  thesisId: string
  version: number
  contentRevision: string
  fileId: string
  reportId: string
  items: RedactionSelection[]
  paused?: boolean
}>()
const emit = defineEmits<{
  applied: [fileId: string]
  close: [reason?: 'unavailable' | 'cancelFailed']
  retry: []
}>()
const dialog = ref<HTMLDialogElement>()
const controls = ref<InstanceType<typeof ManuscriptControls>>()
const ready = ref<PdfTransform>()
const pending = ref(''), error = ref('')
const key = crypto.randomUUID()
const page = ref(props.items[0]!.page), zoom = ref(0), fit = ref(0), fitWidth = ref(true)
const rendered = ref(false)
const pages = computed(() => {
  const groups = new Map<number, string[]>()
  for (const { page, term } of props.items) {
    if (!groups.has(page)) groups.set(page, [])
    groups.get(page)!.push(term)
  }
  return groups
})
const marker = computed(() => '*'.repeat(Array.from(pages.value.get(page.value)?.[0] ?? '').length))
const reader = ref<InstanceType<typeof ManuscriptPage>>()
function showPage(target: number) {
  if (page.value === target) reader.value?.highlight()
  else page.value = target
}
let closed = false
watch([page, zoom, fitWidth, () => props.paused], () => { rendered.value = false }, { flush: 'sync' })
watch(() => props.paused, paused => {
  if (!paused && !ready.value && !error.value) void request('generate')
})

async function request(action: 'generate' | 'cancel' | 'apply') {
  if (pending.value || closed || (props.paused && action !== 'cancel')) return
  error.value = ''
  pending.value = action
  try {
    if (action === 'generate') {
      const result = await generateRedaction(props.thesisId, {
        expected_version: props.version, file_id: props.fileId,
        report_id: props.reportId, finding_indexes: props.items.map(i => i.index),
      }, key)
      if (closed) return
      if (result.status !== 'READY') return emit('close', 'unavailable')
      ready.value = result
    } else if (action === 'cancel') {
      if (ready.value) await cancelPdfTransform(ready.value.operation_id, props.version)
      if (!closed) emit('close')
    } else if (ready.value && rendered.value) {
      const applied = await applyPdfTransform(ready.value.operation_id, props.version, props.contentRevision)
      if (!closed) emit('applied', applied.new_file_id)
    }
  } catch (e) {
    if (closed) return
    if (isAccessDenied(e) || (apiStatus(e) === 409 && apiErrorCode(e) !== 'IDEMPOTENCY_CONFLICT')) {
      return emit('close', 'unavailable')
    }
    if (action === 'cancel') return emit('close', 'cancelFailed')
    error.value = action === 'apply' ? '暂时无法确认替换结果，请重试确认或重新加载草稿核对。'
      : apiStatus(e) === 422 ? '无法可靠替换所选文字。请缩小选择范围，或在源文件中修改后重新上传匿名版。'
      : '暂时无法生成预览，原稿未变动。请稍后重试。'
  } finally {
    pending.value = ''
  }
}
onMounted(() => {
  dialog.value?.showModal()
  void request('generate')
})
onBeforeUnmount(() => {
  closed = true
  dialog.value?.close?.()
})
</script>

<template>
  <dialog ref="dialog" aria-labelledby="replace-title" @cancel.prevent="request('cancel')">
    <header>
      <h2 id="replace-title">匿名版替换预览</h2>
      <span>{{ pages.size }} 页 · {{ items.length }} 项</span>
    </header>
    <p v-if="paused" role="alert">预览已暂停，需重新核对草稿。<button type="button" @click="$emit('retry')">重新核对</button></p>
    <template v-else>
      <nav aria-label="替换范围">
        <button v-for="[target, terms] in pages" :key="target" type="button" :aria-pressed="page === target"
          @click="showPage(target)">第 {{ target }} 页 · {{ terms.join('、') }}</button>
      </nav>
      <p v-if="pending === 'generate'" role="status">正在生成匿名副本，尚未替换材料…</p>
      <template v-if="ready">
        <div class="controls">
          <ManuscriptControls ref="controls" v-model:page="page" v-model:zoom="zoom" v-model:fit-width="fitWidth"
            :count="ready.page_count" :scale="zoom || fit" />
        </div>
        <div class="paper" @keydown="controls?.turnByKey($event)">
          <ManuscriptPage ref="reader" :source="ready.new_file_id" :page="page" :zoom="zoom" :fit-width="fitWidth"
            hide-heading label="匿名副本" :term="marker" @fit="fit = $event" @rendered="rendered = $event === page"
            @denied="$emit('close', 'unavailable')" />
        </div>
      </template>
      <p v-if="error" role="alert">{{ error }}</p>
    </template>
    <footer>
      <span>所选页内的同词均换为星号，请核对排版。原始论文不变。</span>
      <button type="button" data-cancel-redaction :disabled="!!pending" @click="request('cancel')">取消</button>
      <button v-if="error && !ready" type="button" :disabled="!!pending || paused" @click="request('generate')">重试预览</button>
      <button v-else class="primary" type="button" data-apply-redaction :disabled="!!pending || paused || !ready || !rendered"
        @click="request('apply')">{{ pending === 'apply' ? '正在替换…' : '确认替换并复检' }}</button>
    </footer>
  </dialog>
</template>

<style scoped>
dialog { margin:auto; width:min(58rem,96vw); max-height:94dvh; padding:1.15rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:white; color:var(--color-primary-active); font-size:.9rem; }
dialog::backdrop { background:#13253966; }
header, nav, .controls, footer { display:flex; align-items:center; gap:.5rem; flex-wrap:wrap; }
h2 { margin-right:auto; font-weight:600; font-size:1.12rem; }
span { color:var(--color-blind-rail); font-size:.84rem; }
nav { margin:.8rem 0; max-height:6rem; overflow:auto; }
button { border:1px solid var(--color-border); border-radius:var(--radius-sm); padding:.5rem .85rem; cursor:pointer; overflow-wrap:anywhere; }
button:enabled:hover, button[aria-pressed=true] { color:var(--color-primary); background:var(--color-primary-50); border-color:currentColor; }
.controls { justify-content:space-between; border:1px solid var(--color-border); padding:.3rem; }
.paper { height:clamp(12rem,57dvh,46rem); background:#e7edf5; }
[role=alert] { color:var(--color-danger); margin-top:.5rem; }
footer { margin-top:1rem; justify-content:end; }
footer span { margin-right:auto; }
button.primary, button.primary:enabled:hover { background:var(--color-primary); color:white; border-color:transparent; }
button.primary:enabled:hover { background:var(--color-primary-hover); }
button:disabled { cursor:default; opacity:.55; }
@media(max-width:760px) {
  dialog { padding:.75rem; }
  .controls { gap:.25rem; }
  .paper { height:48dvh; }
  footer span { flex-basis:100%; }
}
</style>
