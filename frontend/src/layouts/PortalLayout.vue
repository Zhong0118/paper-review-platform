<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Calendar, ChatDotSquare, DataAnalysis, DataLine, DocumentChecked, Files, Reading, Stamp, Tickets, User } from '@element-plus/icons-vue'
import type { NavigationItem } from '@/types/roles'

import { useAuthStore } from '@/stores/auth'
import AppHeader from '@/components/app/AppHeader.vue'

const props = withDefaults(
  defineProps<{
    menuItems: NavigationItem[]
    activePath?: string
    contextLabel?: string
    userName?: string
    backgroundLocked?: boolean
    focused?: boolean
  }>(),
  { backgroundLocked: false },
)

const demoEnabled=import.meta.env.VITE_DEMO_MODE==='true'
const auth=demoEnabled ? undefined : useAuthStore()

const school = computed(() => !demoEnabled && props.activePath?.startsWith('/school/'))
const platform = computed(() => !demoEnabled && props.activePath?.startsWith('/platform/'))
const inlineNav = computed(() => platform.value || (!demoEnabled && (
  props.activePath?.startsWith('/student/') || props.activePath === '/expert/tasks' || props.activePath === '/expert/profile'
)))
const schoolNav = ref<HTMLElement>()
function revealCurrent() {
  const nav = schoolNav.value
  const item = nav?.querySelector<HTMLElement>('a[aria-current="page"]')
  if (!nav || !item || nav.scrollWidth <= nav.clientWidth) return
  const bounds = nav.getBoundingClientRect(), link = item.getBoundingClientRect()
  if (link.left < bounds.left || link.right > bounds.right) {
    nav.scrollLeft += link.left - bounds.left - (bounds.width - link.width) / 2
  }
}
watch([schoolNav, () => props.activePath], revealCurrent, { flush:'post' })
onMounted(() => window.addEventListener('resize', revealCurrent))
onBeforeUnmount(() => window.removeEventListener('resize', revealCurrent))
const schoolIcons = {
  '/school/format-checks': Files,
  '/school/preparation': DocumentChecked, '/school/progress': DataLine, '/school/results': Stamp,
  '/school/objections': ChatDotSquare, '/school/statistics': DataAnalysis, '/school/batch-rules': Calendar, '/school/members': User,
  '/school/disciplines': Reading, '/school/sensitive-terms': Tickets,
} as const
const groups = computed(() => [
  { name: '审核业务', items: props.menuItems.filter(item => !management.has(item.path)) },
  { name: '学校管理', items: props.menuItems.filter(item => management.has(item.path)) },
])
const management = new Set(['/school/batch-rules', '/school/members', '/school/disciplines', '/school/sensitive-terms'])

function blockBackgroundInteraction(event: Event) {
  if (!props.backgroundLocked) return
  event.preventDefault()
  event.stopPropagation()
  if (event.type === 'focusin' && event.target instanceof HTMLElement) event.target.blur()
}
</script>

<template>
  <div class="portal-layout">
    <div
      class="portal-layout__background"
      :class="{ school, 'inline-nav': inlineNav, focused }"
      :inert="backgroundLocked || undefined"
      :aria-hidden="backgroundLocked ? 'true' : undefined"
      @click.capture="blockBackgroundInteraction"
      @focusin.capture="blockBackgroundInteraction"
      @keydown.capture="blockBackgroundInteraction"
    >
      <AppHeader v-if="!focused" :sidebar="school" :separate-navigation="!school && !inlineNav"
        :context-label="platform ? '平台端' : contextLabel"
        :user-name="demoEnabled ? userName : (auth?.user?.displayName || auth?.user?.username || '身份未取得')">
        <template #navigation>
          <nav v-if="school" ref="schoolNav" class="school-nav" aria-label="主导航">
            <template v-for="group in groups" :key="group.name">
              <strong v-if="group.items.length">{{ group.name }}</strong>
              <RouterLink v-for="item in group.items" :key="item.path" :to="item.path" :aria-current="item.path === activePath ? 'page' : undefined">
                <component :is="schoolIcons[item.path as keyof typeof schoolIcons]" aria-hidden="true" />
                {{ item.label }}
              </RouterLink>
            </template>
          </nav>
          <nav v-else-if="menuItems.length" class="portal-layout__nav" aria-label="主导航">
            <RouterLink v-for="item in menuItems" :key="item.path" :to="item.path"
              :aria-current="item.path === activePath ? 'page' : undefined">
              {{ item.label }}
            </RouterLink>
          </nav>
        </template>
      </AppHeader>
      <main class="portal-layout__content">
        <slot />
      </main>
    </div>
    <slot name="modal" />
  </div>
</template>

<style scoped>
.portal-layout {
  width: 100%;
  min-height: 100vh;
  background: var(--color-page);
}

.portal-layout__background {
  min-height: 100vh;
}

.portal-layout__nav {
  display: flex;
  gap: 1.25rem;
  overflow-x: auto;
  padding: 0 1.25rem;
  border-bottom: 1px solid #dfe5ea;
  background: white;
}

.portal-layout__nav a {
  padding: 0.875rem 0.25rem 0.75rem;
  border-bottom: 3px solid transparent;
  color: #5c6975;
  font-size: 0.8125rem;
  text-decoration: none;
  white-space: nowrap;
}

.portal-layout__nav a[aria-current='page'] {
  border-bottom-color: #1b4f8a;
  color: #123d6b;
  font-weight: 700;
}

.portal-layout__content {
  width: 100%;
  padding: clamp(1rem, 2.5vw, 2.5rem);
}

.school { background:white; }
.inline-nav .portal-layout__content { padding-block:clamp(1rem,1.5vw,1.5rem); }
.inline-nav .portal-layout__nav { align-self:stretch; border:0; background:none; padding:0 .75rem; }
.inline-nav .portal-layout__nav a { display:flex; align-items:center; padding:.25rem .25rem .0625rem; font-size:.9rem; }
.inline-nav .portal-layout__nav a:hover { color:var(--color-primary); }
@media(max-width:900px) {
  .inline-nav :deep(.app-header) { flex-wrap:wrap; gap:.25rem; padding-top:.65rem; }
  .inline-nav .portal-layout__nav { order:1; flex:1 0 100%; min-width:0; padding:0; gap:1rem; }
  .inline-nav .portal-layout__nav a { min-height:2.6rem; font-size:.84rem; }
}
.school .portal-layout__content { min-width:0; padding:clamp(1rem,2.15vw,2rem); }
.focused .portal-layout__content { padding:0; }
.school-nav { display:flex; gap:.25rem; flex-direction:column; margin:0 0 1.75rem; }
.school-nav strong { margin:1.35rem .85rem .4rem; font-weight:500; font-size:.75rem; color:#617389; }
.school-nav a { display:flex; align-items:center; gap:.7rem; padding:.7rem .85rem; color:#374e67; font-size:.915rem; border-radius:.4rem; white-space:nowrap; }
.school-nav svg { width:1.15rem; height:1.15rem; }
.school-nav a:hover { background:#eaf0f6; }
.school-nav [aria-current] { background:#deebfa; font-weight:600; color:var(--color-primary-active); }
@media(min-width:1150px) {
  .school:not(.focused) { display:grid; grid-template-columns:clamp(12.5rem,15.5vw,14rem) minmax(0,1fr); align-items:start; }
}
@media(max-width:1149px) {
  .school-nav { order:1; scrollbar-width:thin; flex:1 1 100%; min-width:0; overflow:auto; flex-direction:row; margin:0; padding-bottom:.5rem; }
  .school-nav strong { display:none; }
  .school-nav a { flex-shrink:0; }
  .school-nav a { font-size:.85rem; padding:.6rem; }
}
</style>
