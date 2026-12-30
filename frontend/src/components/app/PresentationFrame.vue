<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { Close, FullScreen } from '@element-plus/icons-vue'

defineProps<{ title: string; asOf: string; startDate: string | null; endDate: string | null; subtitle?: string }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const fullscreen = ref(false)
const canExpand = document.fullscreenEnabled && !document.fullscreenElement
const error = ref(false)
let fullscreenTimer: ReturnType<typeof setTimeout>
const dateFormat = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short', hour12: false })

function syncFullscreen() {
  clearTimeout(fullscreenTimer)
  error.value = false
  fullscreen.value = document.fullscreenElement === document.documentElement
}

async function toggleFullscreen() {
  error.value = false
  // Embedded browsers may expose the API but ignore the fullscreen request.
  clearTimeout(fullscreenTimer)
  fullscreenTimer = setTimeout(() => { error.value = true }, 2000)
  try {
    if (fullscreen.value) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
    syncFullscreen()
  } catch {
    clearTimeout(fullscreenTimer)
    error.value = true
  }
}

onMounted(() => {
  dialog.value?.showModal()
  if (canExpand) document.addEventListener('fullscreenchange', syncFullscreen)
})

onBeforeUnmount(() => {
  clearTimeout(fullscreenTimer)
  document.removeEventListener('fullscreenchange', syncFullscreen)
  if (canExpand && document.fullscreenElement === document.documentElement) void document.exitFullscreen()
  dialog.value?.close()
})
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="presentation" :aria-label="title" @cancel.prevent="emit('close')">
      <header>
        <h1>{{ title }}</h1>
        <span v-if="subtitle" class="scope">{{ subtitle }}</span>
        <span>{{ startDate ? startDate === endDate ? startDate + ' 送出' : startDate + ' 至 ' + endDate + ' 送出' : '全部送出日期' }}</span>
        <span>截至 {{ dateFormat.format(new Date(asOf)) }} 北京时间</span>
        <div>
          <button v-if="canExpand" type="button" @click="toggleFullscreen">
            <FullScreen aria-hidden="true" />{{ fullscreen ? '退出全屏' : '全屏' }}
          </button>
          <button type="button" autofocus @click="emit('close')"><Close aria-hidden="true" />退出大屏</button>
        </div>
      </header>
      <p v-if="error" role="alert">浏览器未能切换全屏，仍可在窗口中查看</p>
      <main><slot /></main>
    </dialog>
  </Teleport>
</template>

<style scoped>
:global(html:has(.presentation[open])) { overflow:hidden; }
.presentation {
  position:fixed; inset:0; margin:0; padding:0; width:100%; height:100%; max-width:none; max-height:none;
  border:0; overflow:auto; background:var(--color-page); color:var(--color-text-primary);
  font-family:var(--font-body); font-variant-numeric:tabular-nums;
}
header { display:flex; align-items:center; flex-wrap:wrap; padding:1rem 1.75rem; gap:.4rem 1rem; border-bottom:1px solid var(--color-border); background:var(--color-bg); color:var(--color-text-secondary); font-size:.875rem; }
h1 { font-size:var(--text-h1); font-weight:600; color:var(--color-text-strong); }
.scope { color:var(--color-text-primary); font-weight:550; overflow-wrap:anywhere; }
header div, header button { display:flex; align-items:center; gap:.5rem; }
header div { margin-left:auto; }
header button { min-height:var(--control-height); padding:0 .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); color:var(--color-primary); font-weight:550; cursor:pointer; transition:background-color var(--duration-fast),border-color var(--duration-fast); }
header button:hover { border-color:var(--color-border-hover); background:var(--color-surface-hover); }
header svg { width:1rem; height:1rem; }
main { padding:1.125rem 1.75rem; }
p { padding:.5rem 1.75rem; border-bottom:1px solid var(--color-status-danger-border); background:var(--color-status-danger-bg); color:var(--color-status-danger-fg); font-size:.875rem; }
@media(min-width:981px) and (max-height:780px) {
  header { padding-block:.65rem; }
  main { padding-block:.75rem; }
}
@media(max-width:760px) {
  header { padding:.65rem .85rem; gap:.3rem .5rem; font-size:.8rem; }
  header span { flex-basis:100%; order:1; }
  h1 { font-size:1.125rem; }
  header button { min-height:2.5rem; padding:0 .625rem; gap:.25rem; }
  main { padding:.75rem; }
}
</style>
