<script setup lang="ts">
import { computed, ref } from 'vue'
import { previewCatalogImport,applyCatalogImport,type ImportPreview } from '@/api/catalogs'
const preview=ref<ImportPreview|null>(null),busy=ref(false),error=ref(''),notice=ref('')
const emit=defineEmits<{imported:[]}>()
const hasChanges = computed(() => preview.value &&
  [preview.value.disciplines, preview.value.institutions].some(row => row.added > 0 || row.changed > 0))
async function inspect(){busy.value=true;error.value='';notice.value='';preview.value=null;try{preview.value=await previewCatalogImport()}catch{error.value='官方目录预览失败，请重试。'}finally{busy.value=false}}
async function apply(){if(!preview.value)return;busy.value=true;error.value='';try{await applyCatalogImport(preview.value.fingerprint);preview.value=null;notice.value='官方目录已导入，不会自动创建入驻学校。';emit('imported')}catch{preview.value=null;error.value='导入未完成或预览已过期，请重新预览。'}finally{busy.value=false}}
</script>

<template>
  <section class="official-import">
    <header>
      <div>
        <h2>官方基础目录</h2>
        <p>研究生目录 2022 · 全国高校名单 2026</p>
      </div>
      <button type="button" :disabled="busy" @click="inspect">{{ busy && !preview ? '预览中…' : '预览官方目录导入' }}</button>
    </header>
    <p v-if="error" class="work-note danger" role="alert">{{ error }}</p>
    <p v-if="notice" class="work-note success" role="status">{{ notice }}</p>
    <div v-if="preview" class="preview">
      <table aria-label="目录变更预览">
        <thead><tr><th scope="col">目录</th><th scope="col">新增</th><th scope="col">更新</th><th scope="col">未变</th></tr></thead>
        <tbody>
          <tr><th scope="row">学科</th><td :class="{ changed: preview.disciplines.added }">{{ preview.disciplines.added }}</td><td :class="{ changed: preview.disciplines.changed }">{{ preview.disciplines.changed }}</td><td>{{ preview.disciplines.unchanged }}</td></tr>
          <tr><th scope="row">院校</th><td :class="{ changed: preview.institutions.added }">{{ preview.institutions.added }}</td><td :class="{ changed: preview.institutions.changed }">{{ preview.institutions.changed }}</td><td>{{ preview.institutions.unchanged }}</td></tr>
        </tbody>
      </table>
      <ul v-if="preview.sources.length" aria-label="目录来源">
        <li v-for="source in preview.sources" :key="source.url">
          <a :href="source.url" target="_blank" rel="noopener noreferrer">{{ source.name }}（{{ source.version }}）</a>
        </li>
      </ul>
      <footer v-if="hasChanges">
        <span>仅更新基础目录，学校需单独开通</span>
        <button type="button" :disabled="busy" @click="apply">{{ busy ? '导入中…' : '确认导入当前预览' }}</button>
      </footer>
      <p v-else class="work-note" role="status">目录已是最新，无需导入</p>
    </div>
  </section>
</template>

<style scoped>
.official-import,.preview { display:grid; grid-template-columns:minmax(0,1fr); gap:.875rem; min-width:0; color:var(--color-text-secondary); font-size:.875rem; font-variant-numeric:tabular-nums; }
.official-import { padding:1rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); }
header,footer { display:flex; align-items:center; flex-wrap:wrap; justify-content:space-between; gap:.625rem; }
h2 { color:var(--color-text-strong); font-size:1rem; font-weight:600; }
header p { font-size:.8125rem; }
button { min-height:var(--control-height); padding:0 .875rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); color:var(--color-primary); font-weight:550; cursor:pointer; transition:border-color var(--duration-fast),background-color var(--duration-fast); }
button:enabled:hover { border-color:var(--color-border-hover); background:var(--color-surface-hover); }
button:disabled { opacity:.55; cursor:wait; }
footer button { border-color:var(--color-primary); background:var(--color-primary); color:var(--color-text-inverse); }
footer button:enabled:hover { border-color:var(--color-primary-hover); background:var(--color-primary-hover); }
table { width:100%; border-collapse:collapse; }
th,td { padding:.5rem .75rem; border-bottom:1px solid var(--color-border); text-align:right; }
th { font-weight:500; }
th:first-child { text-align:left; }
thead { background:var(--color-surface-header); font-size:.8125rem; }
tbody th { color:var(--color-text-primary); }
.changed { color:var(--color-primary); font-weight:600; }
ul { display:flex; flex-wrap:wrap; gap:.375rem 1rem; list-style:none; font-size:.8125rem; }
a { color:var(--color-primary); text-decoration:underline; text-underline-offset:.2em; overflow-wrap:anywhere; }
@media(max-width:640px) {
  button { min-height:2.5rem; }
  footer button { flex:1 1 100%; }
}
</style>
