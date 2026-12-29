<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Close } from '@element-plus/icons-vue'
import { useAuthStore } from '@/stores/auth'
import { previewExpertImport, applyExpertImport, downloadExpertTemplate, type ExpertImportPreview } from '@/api/expertOperations'
const emit = defineEmits<{ close: []; applied: [count: number] }>()
const auth = useAuthStore(), dialog = ref<HTMLDialogElement>(), file = ref<File>(), pending = ref<ExpertImportPreview>()
const busy = ref(false), error = ref(''), now = ref(Date.now())
let generation = 0, key = '', timer: ReturnType<typeof setInterval> | undefined
const expired = computed(() => !!pending.value && Date.parse(pending.value.expires_at) <= now.value)
const labels: Record<string, string> = { unit: '单位', title: '职称', discipline_codes: '学科', province_name: '省份', doctoral_supervisor: '博导', masters_supervisor: '硕导', research_directions: '研究方向', keywords: '关键词', source_url: '来源链接', source_note: '来源说明' }
function display(value: unknown, field: string) {
  if (value == null) return field.endsWith('_supervisor') ? '未知' : '清空'
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (Array.isArray(value)) return value.join('、') || '清空'
  return String(value) || '清空'
}
function close() { if (!busy.value) emit('close') }
function invalidate() { generation++; pending.value = undefined; file.value = undefined; emit('close') }
watch(() => [auth.user?.id, auth.user?.tenantId, auth.user?.role], invalidate)
onMounted(() => { dialog.value?.showModal?.(); timer = setInterval(() => { now.value = Date.now() }, 1000) })
onBeforeUnmount(() => { generation++; clearInterval(timer); dialog.value?.close?.() })
function choose(event: Event) {
  generation++; pending.value = undefined; error.value = ''; key = ''
  file.value = (event.target as HTMLInputElement).files?.[0]
  if (file.value && file.value.size > 1024 * 1024) { file.value = undefined; error.value = 'CSV 不得超过 1 MiB' }
}
async function template() {
  const current = generation
  try {
    const blob = await downloadExpertTemplate()
    if (current !== generation) return
    const url = URL.createObjectURL(blob), link = document.createElement('a')
    link.href = url; link.download = 'expert-profile-template.csv'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch { if (current === generation) error.value = '模板下载失败，请重试' }
}
async function preview() {
  if (!file.value || busy.value) return
  const current = ++generation; busy.value = true; error.value = ''; pending.value = undefined
  try {
    const result = await previewExpertImport(file.value)
    if (current !== generation) return
    pending.value = result; now.value = Date.now(); key = crypto.randomUUID()
  } catch { if (current === generation) error.value = '预览失败，请检查 UTF-8 编码、模板列和 500 行限制后重试' }
  finally { if (current === generation) busy.value = false }
}
async function apply() {
  if (!pending.value || pending.value.errors.length || expired.value || busy.value) return
  const current = generation; busy.value = true; error.value = ''
  try {
    const result = await applyExpertImport(pending.value.preview_id, key)
    if (current === generation) emit('applied', result.updated_count)
  } catch (cause) {
    if (current !== generation) return
    const status = (cause as { response?: { status?: number } })?.response?.status
    if (status === 409 || status === 404) { pending.value = undefined; error.value = '预览失效或档案已变更，整批未更新，请重新预览' }
    else error.value = '请求未确认，可再次确认导入，系统会防止重复写入'
  } finally { if (current === generation) busy.value = false }
}
</script>
<template>
  <dialog ref="dialog" role="dialog" aria-modal="true" aria-labelledby="expert-import-title" @cancel.prevent="close">
    <header><h2 id="expert-import-title">导入专家资料</h2><button type="button" class="icon" aria-label="关闭导入" :disabled="busy" @click="close"><Close width="18" aria-hidden="true" /></button></header>
    <p>仅更新已有专家，按登录名精确匹配。不创建账号，不改变资格、服务状态和回避信息。</p>
    <ul class="hint">
      <li>UTF-8 编码，最多 1 MiB、500 行。列表用英文分号分隔，导师资格填 true、false 或留空</li>
      <li>空白可空字段将清空已有值，请逐项核对差异后确认</li>
      <li>来源链接仅作记录，不自动采集，也不代表已核验</li>
    </ul>
    <div class="source">
      <label>选择专家 CSV<input type="file" accept=".csv,text/csv" :disabled="busy" @change="choose" /></label>
      <button type="button" :disabled="busy" @click="template">下载 CSV 模板</button>
      <button type="button" class="plain" data-action="preview-import" :disabled="!file || busy" @click="preview">{{ busy ? '处理中…' : '生成预览' }}</button>
    </div>
    <Transition name="import"><p v-if="error" class="work-note danger" role="alert">{{ error }}</p></Transition>
    <Transition name="import"><section v-if="pending" class="preview" aria-label="导入预览">
      <template v-if="!expired">
        <p class="hint">共 {{ pending.changes.length }} 位专家 · 预览有效至 {{ new Date(pending.expires_at).toLocaleTimeString() }}</p>
        <ul v-if="pending.errors.length" class="work-note danger" role="alert"><li v-for="e in pending.errors" :key="e.row">第 {{ e.row }} 行：{{ e.message }}</li></ul>
        <article v-for="change in pending.changes" :key="change.expert_id">
          <h3>{{ change.username }}</h3>
          <p v-if="!Object.keys(change.diff).length" class="hint">无变化，将跳过更新</p>
          <dl v-else><template v-for="(values, field) in change.diff" :key="field"><dt>{{ labels[field] || field }}</dt><dd><span>{{ display(values.before, field) }}</span> → <strong>{{ display(values.after, field) }}</strong></dd></template></dl>
        </article>
      </template>
      <p v-else class="work-note warning" role="alert">预览已过期，请重新预览</p>
    </section></Transition>
    <footer>
      <button type="button" class="plain" :disabled="busy" @click="close">取消</button>
      <button v-if="pending" type="button" class="primary" data-action="apply-import" :disabled="busy || expired || pending.errors.length > 0" @click="apply">确认导入</button>
    </footer>
  </dialog>
</template>
<style scoped>
dialog { margin:auto; width:min(45rem,calc(100vw - 2rem)); max-height:90dvh; overflow:auto; padding:1.25rem 1.5rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); box-shadow:var(--shadow-lg); color:var(--color-text-body); font-size:.875rem; line-height:1.6; font-variant-numeric:tabular-nums; }
dialog::backdrop { background:var(--color-overlay); }
header { display:flex; align-items:center; justify-content:space-between; gap:.75rem; margin-bottom:.5rem; }
h2 { color:var(--color-text-strong); font-size:1.125rem; font-weight:600; }
.hint { color:var(--color-text-secondary); font-size:.8125rem; }
ul.hint { display:grid; gap:.125rem; margin:.5rem 0 1rem; padding-left:1.125rem; list-style:disc; }
.source { display:flex; flex-wrap:wrap; align-items:end; gap:.625rem; padding:.875rem 1rem; border:1px solid var(--color-border); border-radius:var(--radius-sm); background:var(--color-surface-header); }
.source label { display:grid; flex:1 1 14rem; gap:.375rem; min-width:0; color:var(--color-text-primary); font-size:.8125rem; font-weight:550; }
input[type=file] { min-width:0; max-width:100%; color:var(--color-text-secondary); font-weight:400; }
input[type=file]::file-selector-button { min-height:2rem; margin-right:.625rem; padding:0 .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); color:var(--color-text-body); cursor:pointer; }
button { min-height:var(--control-height); padding:0 .5rem; border:1px solid transparent; border-radius:var(--radius-sm); color:var(--color-primary); font-weight:550; cursor:pointer; transition:background-color var(--duration-fast),border-color var(--duration-fast); }
button:enabled:hover { background:var(--color-primary-soft); }
button:disabled { opacity:.55; cursor:default; }
button.icon { display:grid; place-items:center; width:var(--control-height); padding:0; color:var(--color-text-secondary); }
button.plain { padding-inline:1rem; border-color:var(--color-border-strong); background:var(--color-bg); }
button.plain:enabled:hover { border-color:var(--color-border-hover); background:var(--color-surface-hover); }
button.primary { padding-inline:1rem; border-color:var(--color-primary); background:var(--color-primary); color:var(--color-text-inverse); }
button.primary:enabled:hover { border-color:var(--color-primary-hover); background:var(--color-primary-hover); }
.work-note { margin-top:.875rem; }
.preview { margin-top:.875rem; }
article { padding:.75rem 0; border-top:1px solid var(--color-border-subtle); }
.preview > .hint { margin-bottom:.625rem; }
h3 { margin-bottom:.375rem; color:var(--color-text-strong); font-size:.875rem; font-weight:600; overflow-wrap:anywhere; }
dl { display:grid; grid-template-columns:5rem minmax(0,1fr); gap:.375rem .75rem; }
dt,dd span { color:var(--color-text-secondary); }
dd { overflow-wrap:anywhere; }
dd strong { color:var(--color-primary-active); font-weight:600; }
footer { display:flex; justify-content:flex-end; gap:.625rem; margin-top:1.25rem; }
.import-enter-active,.import-leave-active { transition:opacity var(--duration-base) var(--ease-standard); }
.import-enter-from,.import-leave-to { opacity:0; }
@media(max-width:640px) {
  dialog { padding:1rem; }
  button { min-height:2.5rem; }
  footer button { flex:1; }
}
</style>
