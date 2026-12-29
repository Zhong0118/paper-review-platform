<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { getDisciplines,getDisciplineSettings,saveDisciplineSettings,type CatalogOption } from '@/api/catalogs'
import PortalLayout from '@/layouts/PortalLayout.vue'
import { portalMenus } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'
import ProgramCatalogImport from '../components/ProgramCatalogImport.vue'
import CatalogMultiSelect from '@/components/app/CatalogMultiSelect.vue'
const user = useAuthStore()
const programs = ref(false)
const options = ref<CatalogOption[]>([])
const codes = ref<string[]>([])
const version = ref(0), configured = ref(false), loading = ref(true), saving = ref(false)
const error = ref(''), notice = ref(''), confirming = ref(false)
const cancelButton = ref<HTMLButtonElement>(), saveButton = ref<HTMLButtonElement>()

async function load() {
  loading.value = true
  error.value = notice.value = ''
  try {
    const [items, config] = await Promise.all([getDisciplines(), getDisciplineSettings()])
    options.value = items
    codes.value = config.configured ? [...config.codes] : items.map(x => x.code)
    version.value = config.version
    configured.value = config.configured
  } catch {
    options.value = []
    error.value = '目录加载失败，请重试。'
  } finally { loading.value = false }
}
async function cancel() {
  confirming.value = false
  await nextTick()
  saveButton.value?.focus()
}
async function save() {
  if (loading.value || saving.value) return
  error.value = notice.value = ''
  if (!codes.value.length && !confirming.value) {
    confirming.value = true
    await nextTick()
    cancelButton.value?.focus()
    return
  }
  confirming.value = false
  saving.value = true
  try {
    const result = await saveDisciplineSettings([...codes.value], version.value)
    version.value = result.version
    configured.value = true
    notice.value = '本校可选学科已保存，历史论文保持原值。'
  } catch (e) {
    if ((e as {response?:{status?:number}}).response?.status === 409) {
      await load()
      if (!error.value) error.value = '配置已被修改，已刷新，请重新确认后保存。'
    } else error.value = '保存失败，请重试。'
  } finally { saving.value = false }
}
onMounted(load)
</script>
<template>
<PortalLayout :menu-items="portalMenus('school_reviewer',false)" active-path="/school/disciplines" context-label="学校管理 · 可选学科" :user-name="user.user?.displayName ?? ''">
  <section class="school-disciplines">
    <header class="work-tools">
      <h1>本校送审学科</h1>
      <button v-if="!programs && options.length" ref="saveButton" data-save-scope class="primary" :disabled="loading || saving || confirming" @click="save">{{ saving ? '保存中…' : '保存本校范围' }}</button>
    </header>
    <nav class="work-tabs" aria-label="目录设置">
      <button :aria-pressed="!programs" @click="programs=false">开放学科</button>
      <button :aria-pressed="programs" @click="programs=true; confirming=false">校内专业目录</button>
    </nav>
    <div v-show="!programs" class="scope">
      <p v-if="loading" class="work-empty" role="status">正在加载…</p>
      <p v-if="error" class="work-note danger" role="alert">{{error}} <button v-if="!options.length" @click="load">重新加载</button></p>
      <p v-if="notice" class="work-note success" role="status">{{notice}}</p>
      <template v-if="!loading && options.length">
        <div v-if="confirming" role="alertdialog" aria-labelledby="stop-title" aria-describedby="stop-effect" class="stop-all" @keydown.esc="cancel">
          <div>
            <h2 id="stop-title">停止开放全部学科</h2>
            <p id="stop-effect">保存后，学生将无法选择任何新学科。历史论文保持原值。重新选择学科并保存即可恢复。</p>
          </div>
          <div class="stop-actions">
            <button ref="cancelButton" type="button" @click="cancel">取消</button>
            <button type="button" class="destructive" data-confirm-empty @click="save">确认停止开放</button>
          </div>
        </div>
        <div v-else class="work-actions">
          <span>{{configured ? '按已保存范围开放' : '尚未限制，默认开放全部启用学科'}}</span>
          <button :disabled="saving" @click="codes=options.map(item=>item.code)">选择全部</button>
          <button class="caution" :disabled="saving || !codes.length" @click="codes=[]">清空选择</button>
        </div>
        <CatalogMultiSelect v-model="codes" :options="options" label="可用学科" :disabled="saving || confirming" @update:model-value="notice=''" />
      </template>
      <p v-else-if="!loading && !error" class="work-empty">官方目录为空，请联系系统管理员导入。</p>
    </div>
    <ProgramCatalogImport v-show="programs" />
  </section>
</PortalLayout>
</template>
<style scoped>
.school-disciplines, .scope { display:grid; grid-template-columns:minmax(0,1fr); gap:1rem; color:var(--color-text-body); font-size:.875rem; }
.scope { gap:.75rem; }
.work-actions span { margin-right:auto; color:var(--color-text-secondary); }
.stop-all { display:flex; align-items:center; flex-wrap:wrap; justify-content:space-between; gap:.75rem 1.5rem; padding:.875rem 1rem; border:1px solid var(--color-status-danger-border); border-radius:var(--radius-md); background:var(--color-status-danger-bg); }
.stop-all > div:first-child { flex:1 1 20rem; }
.stop-all h2 { color:var(--color-status-danger-fg); font-size:1rem; font-weight:600; }
.stop-all p { margin-top:.25rem; color:var(--color-text-primary); line-height:1.65; }
.stop-actions { display:flex; gap:.625rem; }
.stop-actions button { min-height:2.5rem; padding:0 1rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); font-weight:550; cursor:pointer; transition:background-color var(--duration-fast),border-color var(--duration-fast); }
.stop-actions button:hover { border-color:var(--color-border-hover); }
.stop-actions .destructive { border-color:var(--color-danger); background:var(--color-danger); color:var(--color-text-inverse); }
.stop-actions .destructive:hover { border-color:var(--color-danger-hover); background:var(--color-danger-hover); }
.scope :deep(.catalog-multi) { padding:0; border:0; }
.scope :deep(.catalog-multi legend) { margin-bottom:.5rem; padding:0; }
.scope :deep(.catalog-multi__list) { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(14rem,100%),1fr)); max-height:max(16rem,calc(100dvh - 21rem)); padding:.5rem; border:1px solid var(--color-border); border-radius:var(--radius-md); }
@media(max-width:640px) {
  .scope :deep(.catalog-multi__list label) { min-height:2.5rem; }
  .stop-actions { width:100%; }
  .stop-actions button { flex:1; }
}
</style>
