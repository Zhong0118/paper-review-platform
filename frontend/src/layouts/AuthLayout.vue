<script setup lang="ts">
import BrandMark from '@/components/app/BrandMark.vue'
</script>

<template>
  <div class="auth-layout">
    <section class="auth-layout__context" aria-label="平台介绍">
      <BrandMark subtitle="让每一次评审都可追溯、可信赖" />
      <div class="auth-layout__statement">
        <h1>论文双盲评审</h1>
        <span>提交论文、核验匿名材料、在线评阅与查看结果</span>
      </div>
    </section>
    <main class="auth-layout__content">
      <slot />
    </main>
  </div>
</template>

<style scoped>
.auth-layout {
  display: grid;
  min-height: 100vh;
  grid-template-columns: minmax(20rem, 0.8fr) minmax(24rem, 1.2fr);
  background: var(--color-bg);
}

.auth-layout__context {
  display: flex;
  min-height: 100%;
  flex-direction: column;
  justify-content: space-between;
  gap: 2rem;
  padding: clamp(2rem, 4.5vw, 4.5rem);
  background: var(--color-primary-active);
  color: var(--color-text-inverse);
}

.auth-layout__context :deep(.brand) {
  color: inherit;
}

.auth-layout__context :deep(.brand__seal) {
  background: var(--color-bg);
  color: var(--color-primary-active);
}

.auth-layout__context :deep(.brand__copy small),
.auth-layout__statement span {
  color: var(--color-primary-border);
}

.auth-layout__statement {
  max-width: 34rem;
}

/* 文武线：论文题名页的双线，粗细成对 */
.auth-layout__statement h1 {
  margin: 0 0 1.25rem;
  padding-bottom: 1.375rem;
  border-bottom: 4px double rgb(255 255 255 / 0.45);
  font-family: var(--font-display);
  font-size: clamp(2.25rem, 4vw, 3.5rem);
  font-weight: 600;
  letter-spacing: 0.04em;
  line-height: 1.25;
}

.auth-layout__statement span {
  display: block;
  font-size: 0.9375rem;
  line-height: 1.8;
}

.auth-layout__content {
  display: grid;
  min-width: 0;
  place-items: center;
  padding: clamp(1.5rem, 4vw, 4rem);
}

@media (max-width: 800px) {
  .auth-layout {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto 1fr;
  }

  .auth-layout__context {
    min-height: 0;
    gap: 1.25rem;
    padding: 1.25rem 1.5rem 1.5rem;
  }

  .auth-layout__statement h1 {
    margin-bottom: 0.625rem;
    padding-bottom: 0.625rem;
    font-size: 1.5rem;
  }

  .auth-layout__statement span {
    font-size: 0.8125rem;
    line-height: 1.6;
  }

  .auth-layout__content {
    place-items: start center;
    padding: 1.75rem 1.5rem 2rem;
  }
}
</style>
