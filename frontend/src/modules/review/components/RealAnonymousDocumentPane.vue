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
      <h2>匿名论文</h2>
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
  background: #e4ebf2;
}
header, .tools { display: flex; align-items: center; flex-wrap: wrap; background: white; }
header { gap: .35rem 1rem; padding: .65rem 1rem .25rem; }
h2 { font-size: .95rem; font-weight: 650; }
header span { color: #53636f; font-size: .75rem; margin-right: auto; }
p, [role='alert'] { padding: .75rem 1rem; font-size: .8125rem; color: #53636f; }
[role='alert'] button { cursor: pointer; font-weight: 600; }
a, button { color: var(--color-primary); font-size: .8125rem; }
a:hover { text-decoration: underline; }
.tools {
  justify-content: space-between;
  padding: .25rem .65rem .5rem;
  border-bottom: 1px solid var(--color-border);
  font-size: .82rem;
  color: #475d76;
}
@media (max-width: 999.98px) {
  .real-document { height: 74dvh; min-height: 22rem; }
  .real-document :deep(.surface) { overscroll-behavior-y: auto; }
}
@media (max-width: 480px) {
  header { padding: .45rem .65rem .15rem; gap: .35rem .8rem; }
  h2 { margin-right: auto; }
  header span { flex-basis: 100%; order: 1; }
  .tools { padding: .15rem .25rem .35rem; }
  .tools :deep(button) { min-width: 2rem; min-height: 2.25rem; }
  .tools :deep(input) { width: 2.8rem; min-height: 2rem; font-size: 1rem; }
  .tools :deep(.paging), .tools :deep(.zoom) { gap: .05rem; }
}
@media (max-width: 345px) {
  .tools { justify-content: center; }
}
</style>
