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
  min-height: 4rem;
  gap: 1rem;
  align-items: center;
  padding: 0 1.25rem;
  border-bottom: 1px solid #dfe5ea;
  background: rgb(255 255 255 / 0.94);
  backdrop-filter: blur(10px);
}

.app-header__context {
  padding-left: 1rem;
  border-left: 1px solid #dce3e9;
  color: #596875;
  font-size: 0.8125rem;
}

.app-header__actions {
  display: flex;
  gap: 0.75rem;
  align-items: center;
  margin-left: auto;
}

.app-header__user {
  color: #33414d;
  font-size: 0.8125rem;
  font-weight: 600;
}

.app-header__switch {
  padding: 0.3rem 0.55rem;
  border: 1px solid #c3ced7;
  border-radius: 0.3rem;
  color: #31526e;
  font-size: 0.7rem;
  text-decoration: none;
}
.app-header__logout {
  flex: none;
  padding: .45rem .625rem;
  border: 1px solid var(--color-border);
  border-radius: .3rem;
  font-size: .8125rem;
  color: #1b4f8a;
}
.app-header__logout:hover { background: #f3f7fb; }
.app-header__user { max-width: 13rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 640px) {
  .app-header { padding: 0 .75rem; gap: .5rem; }
  .app-header__context { display: none; }
  .app-header__actions { gap: .375rem; min-width: 0; }
}

.sidebar .app-header__context { overflow-wrap: anywhere; }
@media (min-width: 1150px) {
  .sidebar { position: sticky; top: 0; flex-direction: column; align-items: stretch; gap: 0; padding: 1.55rem .875rem 1rem; border: 0; border-right: 1px solid #dce4ee; background: #f3f6fa; height: 100dvh; min-height: 0; overflow: auto; }
  .sidebar .brand { margin: 0 .875rem; }
  .sidebar .app-header__context { margin: 1.25rem .8rem .3rem; padding: 0 0 1rem; border: 0; border-bottom: 1px solid #dce4ee; }
  .sidebar .app-header__actions { margin: auto 0 0; padding: 1rem .45rem .25rem; border-top: 1px solid #dce4ee; justify-content: space-between; }
  .sidebar .app-header__logout { padding: .4rem; border: none; cursor: pointer; }
}
@media (max-width: 1149px) {
  .sidebar { flex-wrap: wrap; padding-top: .65rem; gap: .5rem; }
  .sidebar .app-header__user { max-width: 6rem; }
}
</style>
