<script setup lang="ts">
import type { DispatchThesisSeed } from '@/demo/types'

defineProps<{ thesis: DispatchThesisSeed | null }>()
</script>

<template>
  <section class="dispatch-detail" data-dispatch-detail aria-label="派单详情">
    <template v-if="thesis">
      <header>
        <h2>派单详情</h2>
        <code v-if="thesis.anonymousId">{{ thesis.anonymousId }}</code>
      </header>
      <dl class="dispatch-detail__grid">
        <div>
          <dt>专业目录</dt>
          <dd>{{ thesis.discipline.code }}<template v-if="thesis.discipline.name && thesis.discipline.name !== thesis.discipline.code"> · {{ thesis.discipline.name }}</template></dd>
        </div>
        <div v-if="thesis.thesisType">
          <dt>论文类型</dt>
          <dd>{{ thesis.thesisType }}</dd>
        </div>
        <div v-if="thesis.tenantName">
          <dt>送审学校</dt>
          <dd>{{ thesis.tenantName }}</dd>
        </div>
        <div v-if="thesis.round">
          <dt>送审轮次</dt>
          <dd>第 {{ thesis.round }} 轮</dd>
        </div>
        <div v-if="thesis.keywords?.length" class="span-2">
          <dt>关键词</dt>
          <dd class="keywords">
            <span v-for="keyword in thesis.keywords" :key="keyword" class="tag">
              {{ keyword }}
            </span>
          </dd>
        </div>
        <div v-if="thesis.avoidRule" class="span-2">
          <dt>回避规则</dt>
          <dd>{{ thesis.avoidRule }}</dd>
        </div>
        <div v-if="thesis.schoolRequirement" class="span-2">
          <dt>学校要求</dt>
          <dd>{{ thesis.schoolRequirement }}</dd>
        </div>
      </dl>
      <p class="dispatch-detail__note">
        候选仅用于人工派单参考，资格、学科与回避规则均需通过校验。
      </p>
    </template>
    <p v-else class="dispatch-detail__empty">请先在待派列表中选择一篇论文查看派单详情。</p>
  </section>
</template>

<style scoped>
.dispatch-detail { padding:1rem; border:1px solid var(--color-border); border-radius:var(--radius-md); background:var(--color-bg); }
.dispatch-detail header { display:flex; align-items:center; gap:.75rem; padding-bottom:.75rem; border-bottom:1px solid var(--color-border); }
.dispatch-detail header h2 { margin:0; color:var(--color-text-strong); font-size:1rem; font-weight:600; }
.dispatch-detail header code { margin-left:auto; color:var(--color-text-secondary); font-family:var(--font-data); font-size:.75rem; }
.dispatch-detail__grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:.75rem 1rem; margin:1rem 0; }
.dispatch-detail__grid .span-2 { grid-column:span 2; }
.dispatch-detail__grid dt { color:var(--color-text-secondary); font-size:.75rem; }
.dispatch-detail__grid dd { margin:.125rem 0 0; color:var(--color-text-primary); font-size:.875rem; line-height:1.55; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.dispatch-detail__grid .keywords { display:flex; flex-wrap:wrap; gap:.25rem; }
.tag { display:inline-block; padding:0 .4rem; border:1px solid var(--color-status-neutral-border); border-radius:var(--radius-xs); background:var(--color-status-neutral-bg); color:var(--color-status-neutral-fg); font-size:.75rem; line-height:1.25rem; }
.dispatch-detail__note { margin:0; padding-top:.75rem; border-top:1px solid var(--color-border); color:var(--color-text-secondary); font-size:.75rem; line-height:1.5; }
.dispatch-detail__empty { margin:0; padding:1.5rem 0; color:var(--color-text-secondary); font-size:.875rem; text-align:center; }
</style>
