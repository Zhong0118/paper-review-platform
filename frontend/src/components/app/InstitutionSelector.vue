<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue'
import { searchInstitutions, type InstitutionOption } from '@/api/catalogs'

defineProps<{ modelValue?: InstitutionOption | null }>()
const emit = defineEmits<{ 'update:modelValue': [value: InstitutionOption | null] }>()
const searchInput = ref<HTMLInputElement>()
const changeButton = ref<HTMLButtonElement>()
const query = ref('')
const rows = ref<InstitutionOption[] | null>(null)
const busy = ref(false)
const error = ref('')
let generation = 0

function resetResults() {
  generation++
  busy.value = false
  rows.value = null
  error.value = ''
}

async function choose(item: InstitutionOption | null) {
  resetResults()
  emit('update:modelValue', item)
  await nextTick()
  if (item) changeButton.value?.focus()
  else {
    searchInput.value?.focus()
    searchInput.value?.select()
  }
}

async function search() {
  if (busy.value) return
  const request = ++generation
  busy.value = true
  error.value = ''
  rows.value = null
  try {
    const result = await searchInstitutions(query.value.trim())
    if (request === generation) rows.value = result
  } catch {
    if (request === generation) error.value = '院校查询失败，请重试。'
  } finally {
    if (request === generation) busy.value = false
  }
}
onBeforeUnmount(() => generation++)
</script>

<template>
  <fieldset>
    <legend>官方院校</legend>
    <div v-if="modelValue" class="institution-choice">
      <span>已选：<code>{{ modelValue.code }}</code> · <strong>{{ modelValue.name }}</strong></span>
      <button ref="changeButton" type="button" data-change-institution @click="choose(null)">重选</button>
    </div>
    <template v-else>
      <div class="institution-choice">
        <input ref="searchInput" v-model="query" type="search" aria-label="院校名称或学校标识码"
          placeholder="校名或 10 位标识码" @input="resetResults" @keydown.enter.prevent="search">
        <button type="button" :disabled="busy" @click="search">{{ busy ? '查询中…' : '查询院校' }}</button>
      </div>
      <p v-if="error" class="work-note danger" role="alert">{{ error }}</p>
      <p v-else-if="rows?.length === 0" role="status">未找到院校，请检查关键词或先导入官方目录。</p>
      <div v-else-if="rows" class="institution-options">
        <button v-for="item in rows" :key="item.code" type="button" @click="choose(item)">
          <strong>{{ item.name }}</strong><small><code>{{ item.code }}</code> · {{ item.province }} · {{ item.level || '成人高校' }}</small>
        </button>
      </div>
      <p v-if="rows?.length === 100">最多展示 100 项，请缩小查询范围。</p>
    </template>
  </fieldset>
</template>

<style scoped>
fieldset { min-width:0; padding:0; border:0; color:var(--color-text-secondary); font-size:.8125rem; font-variant-numeric:tabular-nums; }
legend { margin-bottom:.375rem; color:var(--color-text-primary); font-weight:550; }
code { font-family:var(--font-data); }
strong { color:var(--color-text-strong); font-weight:600; }
.institution-choice { display:flex; align-items:stretch; gap:.5rem; }
.institution-choice span { flex:1; align-content:center; min-width:0; padding:.375rem .75rem; border:1px solid var(--color-status-primary-border); border-radius:var(--radius-sm); background:var(--color-surface-selected); font-size:.875rem; line-height:1.5; overflow-wrap:anywhere; }
input,button { min-height:var(--control-height); padding:.375rem .75rem; border:1px solid var(--color-border-strong); border-radius:var(--radius-sm); background:var(--color-bg); font-size:.875rem; transition:border-color var(--duration-fast),background-color var(--duration-fast); }
input { flex:1; min-width:0; color:var(--color-text-primary); }
input::placeholder { color:var(--color-text-tertiary); opacity:1; }
input:focus-visible { border-color:var(--color-focus); outline-offset:0; }
button { flex:none; color:var(--color-primary); font-weight:550; cursor:pointer; }
:is(input,button):enabled:hover { border-color:var(--color-border-hover); }
button:enabled:hover { background:var(--color-surface-hover); }
button:disabled { opacity:.55; cursor:wait; }
.institution-options { max-height:14rem; overflow:auto; margin-top:.5rem; border:1px solid var(--color-border); border-radius:var(--radius-sm); }
.institution-options button { display:block; width:100%; padding:.5rem .75rem; border:0; border-bottom:1px solid var(--color-border-subtle); border-radius:0; font-weight:400; text-align:left; }
.institution-options button:last-child { border-bottom:0; }
.institution-options button:focus-visible { background:var(--color-surface-selected); outline-offset:-2px; }
.institution-options small { display:block; color:var(--color-text-secondary); font-size:.8125rem; }
p { margin-top:.5rem; line-height:1.6; }
@media(max-width:640px) {
  input { min-height:var(--control-height-touch); font-size:1rem; }
  button { min-height:var(--control-height-touch); }
}
</style>
