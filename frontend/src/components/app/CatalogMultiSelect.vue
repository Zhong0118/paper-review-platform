<script setup lang="ts">
import { computed, ref } from 'vue'
const props=defineProps<{modelValue:string[]; options:Array<{code:string;name:string}>; label:string; disabled?:boolean; hideCode?:boolean}>()
const emit=defineEmits<{'update:modelValue':[value:string[]]}>()
const query=ref('')
const filtered=computed(()=>props.options.filter(x=>(props.hideCode ? x.name : `${x.code} ${x.name}`).toLowerCase().includes(query.value.trim().toLowerCase())))
const unknown=computed(()=>props.modelValue.filter(code=>!props.options.some(x=>x.code===code)))
function toggle(code:string,checked:boolean){emit('update:modelValue',checked?[...new Set([...props.modelValue,code])]:props.modelValue.filter(x=>x!==code))}
</script>
<template>
  <fieldset class="catalog-multi" :disabled="disabled">
    <legend>{{ label }}（已选 {{ modelValue.length }} 项）</legend>
    <input v-model="query" type="search" :aria-label="`搜索${label}`" :placeholder="hideCode ? '输入名称搜索' : '输入代码或名称搜索'">
    <div class="catalog-multi__list">
      <label v-for="item in filtered" :key="item.code"><input type="checkbox" :value="item.code" :checked="modelValue.includes(item.code)" @change="toggle(item.code,($event.target as HTMLInputElement).checked)">{{ hideCode ? item.name : `${item.code} · ${item.name}` }}</label>
      <p v-if="!filtered.length">没有可选的匹配项</p>
    </div>
    <p v-for="(code,index) in unknown" :key="code">{{ hideCode ? label + ' ' + (index + 1) : code }}（历史项，当前目录未启用）<button type="button" @click="toggle(code,false)">移除</button></p>
  </fieldset>
</template>
<style scoped>
.catalog-multi { min-width:0; padding:.75rem; border:1px solid var(--color-border); border-radius:var(--radius-md); font-variant-numeric:tabular-nums; }
.catalog-multi legend { padding:0 .25rem; color:var(--color-text-strong); font-weight:550; }
.catalog-multi>input { box-sizing:border-box; width:100%; min-height:var(--control-height); padding:.375rem .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); transition:border-color var(--duration-fast); }
.catalog-multi>input:enabled:hover { border-color:var(--color-border-hover); }
.catalog-multi>input:focus-visible { border-color:var(--color-focus); outline-offset:0; }
.catalog-multi>input::placeholder { color:var(--color-text-tertiary); opacity:1; }
.catalog-multi__list { max-height:15rem; overflow:auto; margin-top:.5rem; }
.catalog-multi__list label { display:flex; align-items:center; gap:.5rem; padding:.4rem; border-radius:var(--radius-xs); cursor:pointer; }
.catalog-multi__list label:hover { background:var(--color-surface-hover); }
.catalog-multi__list input { flex:none; width:auto!important; min-height:0!important; accent-color:var(--color-primary); }
.catalog-multi p { margin:.5rem 0 0; color:var(--color-text-secondary); font-size:.8125rem; }
.catalog-multi p button { margin-left:.5rem; color:var(--color-primary); font-weight:550; cursor:pointer; }
</style>
