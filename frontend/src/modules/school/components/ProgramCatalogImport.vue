<script setup lang="ts">
import {ref,watch} from 'vue'
import {previewPrograms,publishPrograms,type CatalogPreview,type ImportInput} from '@/api/schoolPrograms'
import {useAuthStore} from '@/stores/auth'
const auth=useAuthStore()
const year=ref(new Date().getFullYear()),source=ref(''),edition=ref(''),file=ref<File|null>(null)
const preview=ref<CatalogPreview|null>(null),busy=ref(false),error=ref(''),notice=ref('')
let payload:ImportInput|null=null,epoch=0
watch(()=>[year.value,source.value,edition.value,file.value,auth.user?.id,auth.user?.tenantId],()=>{
  epoch++;preview.value=null;payload=null;notice.value='';error.value=''
},{flush:'sync'})
function failure(e:unknown){return (e as {response?:{data?:{message?:string}}}).response?.data?.message || '操作未完成，请重试'}
async function inspect(){
  const f=file.value;if(!f||busy.value)return
  error.value='';notice.value='';preview.value=null;payload=null
  if(f.size>512000){error.value='CSV 不得超过 512 KB';return}
  const own=epoch;busy.value=true
  try{
    const body={year:year.value,source:source.value,source_version:edition.value,csv:new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer())}
    if(own!==epoch)return
    const result=await previewPrograms(body)
    if(own===epoch){payload=body;preview.value=result}
  }catch(e){if(own===epoch)error.value=e instanceof TypeError?'请使用 UTF-8 编码的 CSV':failure(e)}
  finally{busy.value=false}
}
async function publish(){
  if(!payload||!preview.value?.fingerprint||busy.value)return
  const own=epoch;busy.value=true;error.value=''
  try{
    const result=await publishPrograms(payload,preview.value.fingerprint)
    if(own===epoch){
      const next=result.selectable_count ? '可在批次页绑定。' : '请先核对专业启用状态和本校开放学科。'
      notice.value=`已发布 ${result.year} 年第 ${result.revision} 版，共 ${result.count} 项，启用 ${result.active_count} 项，当前可选 ${result.selectable_count} 项。${next}`
      preview.value=null;payload=null
    }
  }catch(e){if(own===epoch){error.value=failure(e);preview.value=null;payload=null}}
  finally{busy.value=false}
}
</script>
<template><section class="program-import">
<a href="/school-program-template.csv" download>下载 CSV 表头模板</a>
<div class="fields"><label>目录年度<input type="number" v-model.number="year" min="1900" max="2199"></label>
<label>校方出处<input v-model="source" maxlength="512" placeholder="正式文件名或官方链接"></label>
<label>来源版本<input v-model="edition" maxlength="80" placeholder="如 2026 年修订版"></label>
<label>校方 CSV 文件<input type="file" accept=".csv,text/csv" @change="file=($event.target as HTMLInputElement).files?.[0]??null"></label></div>
<p>代码保留前导零。同一年度未列出的条目将保留，停用须显式填写。发布新版本不会更换已绑定批次。</p>
<button type="button" :disabled="busy||!file||!source.trim()||!edition.trim()" @click="inspect">预览校内目录</button>
<Transition><div v-if="preview" class="preview"><h3>{{year}} 年 · 拟发布第 {{preview.revision}} 版</h3>
<p>保留未列出的 {{preview.retained}} 项</p><ul v-if="preview.errors.length" class="work-note danger" role="alert"><li v-for="(e,i) in preview.errors" :key="i">{{e}}</li></ul>
<div class="scroll"><table v-if="preview.changes.length"><thead><tr><th>变动</th><th>校码</th><th>原映射</th><th>拟生效映射</th></tr></thead><tbody><tr v-for="item in preview.changes" :key="item.code"><td>{{item.action}}</td><td>{{item.code}}</td>
<td>{{item.before ? item.before.name+' / '+item.before.official_code+' / '+(item.before.active?'启用':'停用') : '无'}}</td>
<td>{{item.after.name}} / {{item.after.official_code}} {{item.after.official_name}} / {{item.after.active?'启用':'停用'}}</td></tr></tbody></table></div>
<button v-if="preview.fingerprint" type="button" :disabled="busy" @click="publish">确认发布该版本</button></div></Transition>
<p v-if="error" class="work-note danger" role="alert">{{error}}</p><p v-if="notice" class="work-note success" role="status">{{notice}}</p></section></template>
<style scoped>
.program-import { min-width:0; color:var(--color-text-body); font-size:.875rem; line-height:1.6; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.program-import a { color:var(--color-primary); font-weight:550; }
.program-import a:hover { text-decoration:underline; text-underline-offset:.25em; }
.program-import p:not(.work-note) { color:var(--color-text-secondary); font-size:.8125rem; }
.fields { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(22rem,100%),1fr)); gap:.875rem 1rem; margin:.875rem 0; }
.fields label { display:grid; gap:.375rem; min-width:0; color:var(--color-text-primary); font-size:.8125rem; font-weight:550; }
.fields input { width:100%; min-width:0; min-height:var(--control-height); padding:.375rem .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); font-size:.875rem; font-weight:400; transition:border-color var(--duration-fast); }
.fields input:hover { border-color:var(--color-border-hover); }
.fields input:focus-visible { border-color:var(--color-focus); outline-offset:0; }
.fields input::placeholder { color:var(--color-text-tertiary); opacity:1; }
.fields input[type=file] { padding-block:.25rem; }
.fields input::file-selector-button { margin-right:.75rem; padding:.125rem .625rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-xs); background:var(--color-surface-header); color:var(--color-primary); font:inherit; cursor:pointer; }
button { min-height:var(--control-height); margin-block:.875rem; padding:0 .875rem; border-radius:var(--radius-sm); background:var(--color-primary); color:var(--color-text-inverse); font-weight:550; cursor:pointer; transition:background-color var(--duration-fast); }
button:enabled:hover { background:var(--color-primary-hover); }
button:disabled { opacity:.55; cursor:default; }
.preview { padding:1rem 1rem 0; border:1px solid var(--color-border); border-radius:var(--radius-md); }
.preview h3 { color:var(--color-text-strong); font-size:1rem; font-weight:600; }
.preview ul { margin-top:.625rem; }
.scroll { max-height:20rem; margin-top:.625rem; overflow:auto; }
table { width:100%; border-collapse:collapse; }
:is(td,th) { padding:.5rem .625rem; border-bottom:1px solid var(--color-border-subtle); text-align:left; }
th { position:sticky; top:0; background:var(--color-surface-header); color:var(--color-text-secondary); font-size:.8125rem; font-weight:500; white-space:nowrap; }
.program-import > .work-note { margin-top:.5rem; }
.v-enter-active, .v-leave-active { transition:opacity var(--duration-fast); }
.v-enter-from, .v-leave-to { opacity:0; }
</style>
