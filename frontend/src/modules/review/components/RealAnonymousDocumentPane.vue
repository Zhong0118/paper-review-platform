<script lang="ts">
import type { AuthUser } from '@/stores/auth'

// Only a physical page number survives a trip to the task list in this login.
const bookmarks = new WeakMap<AuthUser, Map<string, number>>()
</script>

<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue'
import { getMaterials } from '@/api/expertTasks'
import { getFileContent } from '@/api/files'
import { isAccessDenied } from '@/api/errors'
import ManuscriptControls from '@/components/app/ManuscriptControls.vue'
import ManuscriptPage from '@/components/app/ManuscriptPage.vue'
import { useAuthStore } from '@/stores/auth'

const props = defineProps<{ taskId: string }>()
const emit = defineEmits<{ opened: [fileId: string]; denied: [] }>()
const auth = useAuthStore()
const controls = ref<InstanceType<typeof ManuscriptControls>>()
const pdf = shallowRef<Blob>()
const url = ref('')
const error = ref('')
const retry = ref(0)
const page = ref(1)
const pages = ref(0)
const zoom = ref(0)
const fit = ref(0)
const fitWidth = ref(true)

watch([() => props.taskId, retry], async ([taskId], _, onCleanup) => {
  const controller = new AbortController()
  const { signal } = controller
  const user = auth.user
  let key = ''
  onCleanup(() => {
    controller.abort()
    if (user && key && pages.value) {
      const positions = bookmarks.get(user) ?? new Map<string, number>()
      positions.set(key, page.value)
      bookmarks.set(user, positions)
    }
    if (url.value) URL.revokeObjectURL(url.value)
    url.value = ''
    pdf.value = undefined
    pages.value = fit.value = zoom.value = 0
    fitWidth.value = true
    page.value = 1
  })
  error.value = ''
  try {
    const materials = await getMaterials(taskId, signal)
    if (signal.aborted) return
    if (materials.task_id !== taskId) throw new Error('材料不属于当前任务')
    const file = materials.files.find(item => item.purpose === 'anonymous')
    if (!file) throw new Error('匿名论文暂不可用')
    emit('opened', file.file_id)
    const blob = await getFileContent(file.file_id, signal)
    if (signal.aborted) return
    if (blob.type !== 'application/pdf') throw new Error('文件不是 PDF')
    key = taskId + ':' + file.file_id
    if (user) page.value = bookmarks.get(user)?.get(key) ?? 1
    url.value = URL.createObjectURL(blob)
    pdf.value = blob
  } catch (failure) {
    if (signal.aborted) return
    if (isAccessDenied(failure)) emit('denied')
    else error.value = '匿名论文加载失败，请重试或返回任务列表。'
  }
}, { immediate: true })
</script>

<template>
  <section id="review-document" tabindex="-1" class="real-document" aria-label="匿名论文阅读区"
    @keydown="controls?.turnByKey($event)">
    <header>
      <h2>匿名论文 <small>身份已隔离</small></h2>
      <span>仅限本人评阅，请勿转发或公开</span>
      <a href="#review-form-title">转到评分</a>
      <a v-if="url" :href="page > 1 ? url + '#page=' + page : url" target="_blank"
        rel="noopener noreferrer" title="浏览器可能提供保存和打印功能，仅限本人评阅">在新窗口阅读</a>
    </header>
    <template v-if="pdf">
      <div class="tools" role="group" aria-label="阅读工具">
        <ManuscriptControls ref="controls" v-model:page="page" v-model:zoom="zoom"
          v-model:fit-width="fitWidth" :count="pages" :scale="zoom || fit" />
      </div>
      <ManuscriptPage :source="pdf" :page="page" :zoom="zoom" :fit-width="fitWidth"
        label="匿名论文 PDF" term="" hide-heading @loaded="pages = $event" @fit="fit = $event" />
    </template>
    <div v-else-if="error" role="alert">
      {{ error }}
      <button type="button" data-action="retry-materials" @click="retry++">重新加载</button>
    </div>
    <p v-else role="status">正在加载匿名论文…</p>
  </section>
</template>

<style scoped>
.real-document {
  min-width: 0;
  height: 100%;
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-page);
  overflow: hidden;
}
.real-document:focus-visible, .real-document :deep(.surface:focus-visible) { outline-offset: -2px; }
header, .tools { display: flex; align-items: center; flex-wrap: wrap; background: var(--color-bg); }
/* 左侧竖线只表示身份隔离边界 */
header { gap: .125rem 1rem; padding: .5rem 1rem .25rem; box-shadow: inset 3px 0 var(--color-blind-rail); }
h2 { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem .5rem; margin: 0; color: var(--color-text-strong); font-size: 1rem; font-weight: 600; }
h2 small {
  padding: .0625rem .5rem;
  border-radius: var(--radius-xs);
  background: var(--color-blind-rail-soft);
  color: var(--color-blind-rail);
  font-size: .75rem;
  font-weight: 550;
  line-height: 1.25rem;
}
header span { margin-right: auto; color: var(--color-text-secondary); font-size: .75rem; }
p, [role='alert'] { margin: 0; padding: .75rem 1rem; color: var(--color-text-secondary); font-size: .875rem; }
[role='alert'] { color: var(--color-danger); }
[role='alert'] button { margin-left: .5rem; font-weight: 550; text-decoration: underline; text-underline-offset: .2em; cursor: pointer; }
header a { display: inline-flex; align-items: center; min-height: 2rem; }
a, [role='alert'] button { color: var(--color-primary); font-size: .8125rem; }
a:hover { color: var(--color-primary-active); text-decoration: underline; text-underline-offset: .25em; }
.tools {
  justify-content: space-between;
  padding: .125rem .625rem .5rem;
  border-bottom: 1px solid var(--color-border);
  box-shadow: inset 3px 0 var(--color-blind-rail);
  color: var(--color-text-body);
  font-size: .8125rem;
}
.real-document :deep(.surface) { padding: .75rem; }
@media (max-width: 999.98px) {
  .real-document { height: 74dvh; min-height: 22rem; }
  .real-document :deep(.surface) { overscroll-behavior-y: auto; }
}
@media (max-width: 480px) {
  header { gap: 0 .875rem; padding: .5rem .75rem 0; }
  h2 { flex-basis: 100%; }
  header span { flex-basis: 100%; }
  header a { min-height: 2.5rem; }
  .tools { padding: 0 .375rem .375rem; }
  .tools :deep(button) { min-width: 2rem; }
  .tools :deep(input) { width: 2.8rem; font-size: 1rem; }
  .tools :deep(.paging), .tools :deep(.zoom) { gap: .05rem; }
  .real-document :deep(.surface) { padding: .25rem; }
}
@media (max-width: 345px) {
  .tools { justify-content: center; }
}
</style>
