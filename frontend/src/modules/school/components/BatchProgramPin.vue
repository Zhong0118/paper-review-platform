<script setup lang="ts">
import {computed,ref,onMounted,onBeforeUnmount} from 'vue'
import {listProgramVersions,pinPrograms,type CatalogVersion} from '@/api/schoolPrograms'
import type {ReviewBatch} from '@/api/schoolOperations'
const props=defineProps<{batch:ReviewBatch}>(),emit=defineEmits<{saved:[];busy:[value:boolean]}>()
const versions=ref<CatalogVersion[]>([]),selected=ref(''),error=ref(''),busy=ref(false),loading=ref(true)
const current=computed(()=>versions.value.find(v=>v.id===(props.batch.program_catalog_id || selected.value)))
const canPin=computed(()=>!loading.value && !busy.value && !props.batch.program_catalog_id && !!current.value?.selectable_count)
let active=true;onBeforeUnmount(()=>{active=false})
async function load(){
  loading.value=true;error.value=''
  try{versions.value=await listProgramVersions()}
  catch{versions.value=[];error.value='目录加载失败，请重试'}
  finally{loading.value=false}
}
onMounted(load)
async function save(){if(!canPin.value)return;busy.value=true;error.value=''
  emit('busy',true)
  try{await pinPrograms(props.batch.id,selected.value,props.batch.version);if(active)emit('saved')}
  catch(e){
    const response=(e as {response?:{status?:number;data?:{message?:string}}}).response
    if(active && response?.status===422)await load()
    if(!error.value)error.value=response?.data?.message || '绑定失败，请刷新批次后重试'
  }finally{busy.value=false;emit('busy',false)}
}
</script>
<template>
  <div class="pin">
    <strong>本批校内专业目录</strong>
    <p v-if="loading">正在读取目录…</p>
    <template v-else-if="batch.program_catalog_id || (['DRAFT','OPEN'].includes(batch.status) && versions.length)">
      <p v-if="batch.program_catalog_id">已固定<template v-if="current"> {{current.year}} 年第 {{current.revision}} 版</template></p>
      <label v-else>选定版本
        <select v-model="selected" :disabled="busy" @change="error=''">
          <option value="">请选择</option>
          <option v-for="v in versions" :key="v.id" :value="v.id">{{v.year}} 年第 {{v.revision}} 版 · {{v.source_version}} · 可选 {{v.selectable_count}} 项</option>
        </select>
      </label>
      <p v-if="current" role="status">共 {{current.count}} 项 · 启用 {{current.active_count}} 项 · 当前可选 {{current.selectable_count}} 项</p>
      <template v-if="current?.selectable_count===0 && !error">
        <p v-if="current.active_count">已启用的专业不在开放范围内，请核对<RouterLink to="/school/disciplines">本校送审学科</RouterLink>。</p>
        <p v-else-if="batch.program_catalog_id">固定版本没有启用的专业，学生无法新建论文。请核对本批次安排。</p>
        <p v-else>该版没有启用的专业，请换版或在<RouterLink to="/school/disciplines">本校送审学科</RouterLink>中发布新版本。</p>
      </template>
      <template v-if="!batch.program_catalog_id">
        <p>确认后本批不再换版，未选择校码的既有草稿可继续送审。</p>
        <button type="button" :disabled="!canPin" @click="save">确认固定本批目录</button>
      </template>
    </template>
    <p v-else-if="!error && ['DRAFT','OPEN'].includes(batch.status)">暂无已发布的校内目录，当前沿用官方目录。可在<RouterLink to="/school/disciplines">本校送审学科</RouterLink>中发布校内专业目录。</p>
    <p v-else-if="!error">本批未固定校内目录，沿用官方目录。</p>
    <p v-if="error" class="work-note danger" role="alert">{{error}} <button v-if="!versions.length" @click="load">重试</button></p>
  </div>
</template>
<style scoped>
.pin { display:grid; justify-items:start; gap:.625rem; padding-top:.875rem; color:var(--color-text-body); line-height:1.6; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.pin strong { color:var(--color-text-strong); font-weight:600; }
.pin p:not(.work-note) { margin:0; color:var(--color-text-secondary); font-size:.8125rem; }
.pin label { display:grid; gap:.375rem; min-width:0; max-width:100%; color:var(--color-text-primary); font-size:.8125rem; font-weight:550; }
.pin :is(label > select,.pin > button) { max-width:100%; min-height:var(--control-height); padding:.375rem .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); font-size:.875rem; font-weight:400; cursor:pointer; transition:border-color var(--duration-fast); }
.pin :is(label > select,.pin > button):enabled:hover { border-color:var(--color-border-hover); }
.pin > button { color:var(--color-primary); font-weight:550; }
.pin button:disabled { opacity:.55; cursor:not-allowed; }
.pin a { margin-inline:.2em; color:var(--color-primary); text-decoration:underline; text-underline-offset:.2em; }
</style>
