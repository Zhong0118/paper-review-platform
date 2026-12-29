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
      <span>已选：{{ modelValue.code }} · <strong>{{ modelValue.name }}</strong></span>
      <button ref="changeButton" type="button" data-change-institution @click="choose(null)">重选</button>
    </div>
    <template v-else>
      <div class="institution-choice">
        <input ref="searchInput" v-model="query" type="search" aria-label="院校名称或学校标识码"
          placeholder="校名或 10 位标识码" @input="resetResults" @keydown.enter.prevent="search">
        <button type="button" :disabled="busy" @click="search">{{ busy ? '查询中…' : '查询院校' }}</button>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-else-if="rows?.length === 0" role="status">未找到院校，请检查关键词或先导入官方目录。</p>
      <div v-else-if="rows" class="institution-options">
        <button v-for="item in rows" :key="item.code" type="button" @click="choose(item)">
          <strong>{{ item.name }}</strong> · {{ item.code }} · {{ item.province }} {{ item.level || '成人高校' }}
        </button>
      </div>
      <p v-if="rows?.length === 100">最多展示 100 项，请缩小查询范围。</p>
    </template>
  </fieldset>
</template>

<style scoped>
fieldset { min-width:0; border:0; padding:0; color:#435461; font-size:.8rem }
legend { margin-bottom:.25rem }
.institution-choice { display:flex; align-items:center; gap:.5rem }
.institution-choice span { flex:1; overflow-wrap:anywhere; font-size:.9rem }
input,button { padding:.5rem; border:1px solid #b8c8d2; border-radius:.25rem; min-height:2.4rem }
input { flex:1; min-width:0 }
button { color:var(--color-primary); background:white; font-weight:600; cursor:pointer }
button:disabled { opacity:.6; cursor:wait }
.institution-options { max-height:12rem; overflow:auto; margin-top:.4rem }
.institution-options button { display:block; width:100%; text-align:left; font-weight:400; border-color:var(--color-border) }
button:hover,button:focus-visible { background:#edf5ff }
p { margin-top:.45rem }
[role=alert] { color:var(--color-danger) }
</style>
