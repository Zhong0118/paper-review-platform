<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { ArrowRight, Download } from '@element-plus/icons-vue'
import { isAccessDenied } from '@/api/errors'
import { listChecks, downloadCheck, type CheckRecord } from '@/api/materialChecks'
import type { SensitiveReport } from '@/api/sensitiveChecks'
import { beijingTime } from '@/api/taskTiming'

const props = defineProps<{ thesisId: string; latest?: SensitiveReport; invalidated?: boolean }>()
const id = useId()
const open = ref(false)
const trigger = ref<HTMLButtonElement>()
const loading = ref(false)
const downloading = ref('')
const error = ref('')
const records = ref<CheckRecord[]>([])
const total = ref(0)
const offset = ref(0)
const limit = 5
const conclusions: Record<string, string> = { PASS:'未发现阻断项', FAIL:'发现阻断项', REVIEW_REQUIRED:'需人工核验' }
const origins = { STUDENT:'学生自查', SUBMISSION:'提交复检', SCHOOL:'学校重检' }
let request: AbortController | undefined

function reset() {
  request?.abort()
  error.value = downloading.value = ''
  loading.value = false
  records.value = []
  total.value = 0
}

async function load(start = 0) {
  reset()
  if (!open.value) return
  offset.value = start
  loading.value = true
  request = new AbortController()
  const { signal } = request
  try {
    const result = await listChecks(props.thesisId, start, limit, signal)
    if (signal.aborted) return
    records.value = result.items
    total.value = result.total
  } catch (e) {
    if (!signal.aborted) error.value = isAccessDenied(e) ? '暂时无法访问这篇论文的检测记录' : '检测记录加载失败'
  } finally {
    if (!signal.aborted) loading.value = false
  }
}

async function download(reportId: string) {
  if (downloading.value) return
  error.value = ''
  downloading.value = reportId
  request = new AbortController()
  const { signal } = request
  try {
    await downloadCheck(props.thesisId, reportId, signal)
  } catch (e) {
    if (signal.aborted) return
    if (isAccessDenied(e)) {
      records.value = []
      total.value = 0
      error.value = '报告已不可用，请重新核对检测记录'
    } else error.value = '报告下载失败，请重试'
  } finally {
    if (!signal.aborted) downloading.value = ''
  }
}

watch(open, async expanded => {
  await load()
  if (expanded && open.value && document.activeElement === trigger.value) {
    await nextTick()
    document.getElementById(id)?.querySelector('li,p')?.scrollIntoView?.({block:'nearest'})
  }
})
watch([() => props.thesisId, () => props.latest], () => load(), { flush:'sync' })
onBeforeUnmount(() => request?.abort())
</script>

<template>
  <section class="check-history" aria-label="材料检测记录">
    <div class="history-tools">
      <button ref="trigger" class="trigger" type="button" data-check-history :aria-expanded="open" :aria-controls="id" @click="open = !open">
        <ArrowRight aria-hidden="true" />检测记录与报告{{ open && total ? ' · ' + total : '' }}
      </button>
      <button v-if="open && total" type="button" :disabled="!!downloading" @click="load()">刷新</button>
    </div>
    <div v-if="open" :id="id">
      <p v-if="loading" role="status">正在读取检测记录…</p>
      <p v-else-if="error" role="alert">
        {{ error }} <button v-if="!total" type="button" @click="load()">重新加载</button>
      </p>
      <p v-else-if="!total" role="status">暂无检测记录，检测匿名稿后可下载报告</p>
      <p v-else-if="invalidated" role="status">当前修改尚未核对，以下为此前保存的检测结果</p>
      <ol v-if="records.length">
        <li v-for="item in records" :key="item.id" :class="{ current:item.current && !invalidated }">
          <div class="history-tools">
            <strong><span class="tag">{{ item.current && !invalidated ? '当前稿' : '历史记录' }}</span>V{{ item.version_no }}</strong>
            <time :datetime="item.created_at">{{ beijingTime(item.created_at) }}</time>
          </div>
          <p class="history-title">{{ item.title || '未记录题名' }}</p>
          <p><template v-if="item.origin">{{ origins[item.origin] }} · </template>{{ conclusions[item.auto_conclusion] || '未记录结论' }}
            <span v-if="item.title_status === 'TITLE_NOT_FOUND'"> · 题名待核对</span>
            <span v-else-if="item.title_status === 'NOT_CHECKED'"> · 题名未能核对</span>
            <span v-if="item.format_issue_count != null"> · {{ item.format_issue_count ? '格式提示 ' + item.format_issue_count + ' 项' : '格式未见异常' }}</span>
          </p>
          <div class="history-tools">
            <small>{{ item.terms_version === 0 ? '默认规则' : '规则版本 ' + (item.terms_version ?? '未记录') }}<template v-if="item.page_count"> · {{ item.page_count }} 页</template></small>
            <button type="button" class="download" data-download-check :aria-label="'下载检测报告 PDF · ' + beijingTime(item.created_at)"
              :disabled="!!downloading" @click="download(item.id)"><Download aria-hidden="true" />{{ downloading === item.id ? '正在下载…' : '下载报告 PDF' }}</button>
          </div>
        </li>
      </ol>
      <div v-if="total > limit" class="history-tools">
        <button type="button" :disabled="!offset || !!downloading" @click="load(offset - limit)">上一页</button>
        <span>{{ offset / limit + 1 }} / {{ Math.ceil(total / limit) }}</span>
        <button type="button" :disabled="offset + limit >= total || !!downloading" @click="load(offset + limit)">下一页</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.check-history { container-type:inline-size; min-width:0; margin-top:.5rem; color:var(--color-text-secondary); font-size:.875rem; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.history-tools { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:.25rem .5rem; }
.check-history button { display:inline-flex; align-items:center; gap:.375rem; min-height:2.25rem; color:var(--color-primary); font-weight:550; cursor:pointer; }
.check-history button:hover:enabled { text-decoration:underline; text-underline-offset:.2em; }
.check-history button:disabled { color:var(--color-text-disabled); cursor:default; }
.check-history svg { width:1rem; height:1rem; flex:none; }
.trigger svg { transition:transform var(--duration-fast) var(--ease-standard); }
.trigger[aria-expanded=true] svg { transform:rotate(90deg); }
.check-history ol { margin:0; padding:0; list-style:none; }
.check-history li { padding:.75rem 0; border-top:1px solid var(--color-border-subtle); }
.check-history p { margin:.125rem 0; line-height:1.55; }
.check-history :is(li,p) { scroll-margin-bottom:8rem; }
.check-history strong,.history-title { color:var(--color-text-primary); font-weight:550; }
.check-history :is(time,small) { font-size:.8125rem; }
.check-history [role=alert] { color:var(--color-danger); }
.tag { display:inline-block; margin-right:.375rem; padding:.0625rem .5rem; border:1px solid var(--color-status-neutral-border); border-radius:var(--radius-xs); background:var(--color-status-neutral-bg); color:var(--color-status-neutral-fg); font-size:.75rem; line-height:1.25rem; }
.current .tag { border-color:var(--color-status-primary-border); background:var(--color-status-primary-bg); color:var(--color-status-primary-fg); }

/* 当前稿的报告是主要去处，历史报告保持文字操作 */
.check-history .current .download { padding:0 .75rem; border:1px solid var(--color-primary-border); border-radius:var(--radius-sm); background:var(--color-bg); }
.check-history .current .download:hover:enabled { border-color:var(--color-border-hover); background:var(--color-surface-hover); text-decoration:none; }

@container (min-width:45rem) {
  .check-history li { display:grid; grid-template-columns:10.5rem minmax(0,1fr) auto; align-items:center; gap:0 1rem; padding:.625rem 0; }
  li .history-tools { display:grid; grid-row:1 / 3; justify-content:start; }
  li .history-tools:last-child { grid-column:3; justify-items:end; }
  .check-history li p { grid-column:2; }
}
@container (max-width:26rem) {
  .check-history .current .download { flex:1 1 100%; justify-content:center; margin-top:.25rem; }
}
@media (max-width:640px) { .check-history button { min-height:2.5rem; } }
</style>
