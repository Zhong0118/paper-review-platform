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
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <div v-if="preview" class="preview">
      <table aria-label="目录变更预览">
        <thead><tr><th>目录</th><th>新增</th><th>更新</th><th>未变</th></tr></thead>
        <tbody>
          <tr><th scope="row">学科</th><td>{{ preview.disciplines.added }}</td><td>{{ preview.disciplines.changed }}</td><td>{{ preview.disciplines.unchanged }}</td></tr>
          <tr><th scope="row">院校</th><td>{{ preview.institutions.added }}</td><td>{{ preview.institutions.changed }}</td><td>{{ preview.institutions.unchanged }}</td></tr>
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
      <p v-else role="status">目录已是最新，无需导入</p>
    </div>
  </section>
</template>

<style scoped>
.official-import,.preview { display:grid; gap:.8rem; min-width:0; color:var(--color-text-secondary); font-size:.875rem }
.official-import { border:1px solid var(--color-border); background:white; padding:1rem; border-radius:.4rem }
header,footer { display:flex; align-items:center; flex-wrap:wrap; justify-content:space-between; gap:.6rem }
h2 { font-size:1rem; color:var(--color-text-primary) }
button { padding:.5rem .8rem; border-radius:.3rem; border:1px solid #b8c8d2; color:var(--color-primary); cursor:pointer }
button:disabled { opacity:.6; cursor:wait }
footer button { background:var(--color-primary); color:white; border-color:transparent }
table { width:100%; border-collapse:collapse; font-variant-numeric:tabular-nums }
th,td { padding:.45rem .6rem; text-align:right; border-bottom:1px solid var(--color-border) }
th:first-child { text-align:left }
thead { background:#f5f8fc }
ul { display:flex; flex-wrap:wrap; gap:.4rem 1rem; list-style:none; font-size:.82rem }
a { color:var(--color-primary); text-decoration:underline; text-underline-offset:3px }
[role=alert] { color:var(--color-danger) }
</style>
