<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import BrandMark from './BrandMark.vue'

const props = withDefaults(
  defineProps<{
    contextLabel?: string
    userName?: string
    demoMode?: boolean
    sidebar?: boolean
    separateNavigation?: boolean
  }>(),
  {
    contextLabel: '',
    userName: '',
    demoMode: import.meta.env.VITE_DEMO_MODE === 'true',
  },
)
const router = useRouter()
const leaving = ref(false)

async function logout() {
  if (leaving.value) return
  const auth = useAuthStore()
  leaving.value = true
  try {
    // A blocked navigation must leave the editor and its credentials intact.
    if (!await router.replace('/login')) await auth.logout()
  } finally {
    leaving.value = false
  }
}
</script>

<template>
  <header class="app-header" :class="{ sidebar }">
    <BrandMark compact />
    <span v-if="contextLabel" class="app-header__context">{{ contextLabel }}</span>
    <slot v-if="!separateNavigation" name="navigation" />
    <div class="app-header__actions">
      <slot name="actions" />
      <RouterLink
        v-if="props.demoMode"
        class="app-header__switch"
        data-action="switch-demo-role"
        to="/login"
      >
        切换演示角色
      </RouterLink>
      <span class="app-header__user">{{ userName || (demoMode ? '演示用户' : '身份未取得') }}</span>
      <button v-if="!demoMode" type="button" class="app-header__logout" data-action="logout"
        :disabled="leaving" @click="logout">{{ leaving ? '退出中…' : '退出登录' }}</button>
    </div>
  </header>
  <slot v-if="separateNavigation" name="navigation" />
</template>

<style scoped>
.app-header {
  display: flex;
  min-height: 3.75rem;
  gap: 1rem;
  align-items: center;
  padding: 0 clamp(1rem, 2.5vw, 2.5rem);
  border-bottom: 1px solid var(--color-border);
  background: var(--color-bg);
}

.app-header__context {
  padding-left: 1rem;
  border-left: 1px solid var(--color-border);
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
  line-height: 1.5;
}

.app-header__actions {
  display: flex;
  gap: 0.75rem;
  align-items: center;
  margin-left: auto;
}

.app-header__user {
  max-width: 13rem;
  overflow: hidden;
  color: var(--color-text-primary);
  font-size: 0.8125rem;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.app-header__switch,
.app-header__logout {
  display: inline-flex;
  min-height: 2rem;
  flex: none;
  align-items: center;
  padding: 0 0.75rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-primary);
  font-size: 0.8125rem;
  text-decoration: none;
  cursor: pointer;
  transition: border-color var(--duration-fast), background-color var(--duration-fast);
}

.app-header__switch:hover,
.app-header__logout:enabled:hover {
  border-color: var(--color-border-hover);
  background: var(--color-primary-50);
}

.app-header__logout:disabled {
  color: var(--color-text-secondary);
  cursor: default;
}

@media (max-width: 640px) {
  .app-header { padding-inline: 1rem; gap: .5rem; }
  .app-header__context { display: none; }
  .app-header__actions { gap: .5rem; min-width: 0; }
  .app-header__switch, .app-header__logout { min-height: 2.25rem; }
}

.sidebar .app-header__context { overflow-wrap: anywhere; }
@media (min-width: 1150px) {
  .sidebar { position: sticky; top: 0; flex-direction: column; align-items: stretch; gap: 0; padding: 1.5rem .75rem .75rem; border: 0; border-right: 1px solid var(--color-border); background: var(--color-page); height: 100dvh; min-height: 0; overflow: auto; }
  .sidebar .brand { margin: 0 .75rem; }
  .sidebar .app-header__context { margin: .875rem .75rem 0; padding: 0 0 1rem; border: 0; border-bottom: 1px solid var(--color-border); }
  .sidebar .app-header__actions { margin: auto 0 0; padding: .75rem .25rem 0 .75rem; border-top: 1px solid var(--color-border); justify-content: space-between; }
  .sidebar .app-header__user { min-width: 0; }
  .sidebar .app-header__logout { padding-inline: .5rem; border-color: transparent; background: none; }
  .sidebar .app-header__logout:enabled:hover { background: var(--color-primary-soft); }
}
@media (max-width: 1149px) {
  .sidebar { flex-wrap: wrap; padding-top: .75rem; gap: .5rem 1rem; }
  .sidebar .app-header__user { max-width: 6rem; }
}
</style>
