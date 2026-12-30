<script setup lang="ts">
import { reactive, ref } from 'vue'
import { useRouter } from 'vue-router'

import AuthLayout from '@/layouts/AuthLayout.vue'
import InvitationActivationPanel from '@/modules/auth/components/InvitationActivationPanel.vue'
import LoginChannelTabs, { type LoginChannel } from '@/modules/auth/components/LoginChannelTabs.vue'
import SchoolIdentityPanel from '@/modules/auth/components/SchoolIdentityPanel.vue'
import { defaultRouteByRole } from '@/router/menus'
import { useAuthStore } from '@/stores/auth'
import type { RoleCode } from '@/types/roles'

const props = withDefaults(defineProps<{ demoMode?: boolean }>(), {
  demoMode: import.meta.env.VITE_DEMO_MODE === 'true',
})

const router = useRouter()
const authStore = useAuthStore()
const form = reactive({ account: '', password: '' })
const notice = ref('')
const activeChannel = ref<LoginChannel>('platform')

const demoRoles: Array<{ role: RoleCode; label: string; note: string }> = [
  { role: 'student', label: '学生', note: '提交论文并查看结果' },
  { role: 'school_reviewer', label: '学校管理员', note: '审核材料与发布结果' },
  { role: 'platform_reviewer', label: '百杰运营', note: '专家匹配与派单' },
  { role: 'expert', label: '评审专家', note: '接单并在线评阅' },
  { role: 'supervisor', label: '导师', note: '查看学生评审结果' },
]

async function startDemo(role: RoleCode) {
  authStore.loginAsDemo(role)
  await router.push(defaultRouteByRole[role])
}

const submitting = ref(false)

async function submitFormalLogin() {
  if (submitting.value) return
  notice.value = ''
  if (!form.account.trim() || !form.password) {
    notice.value = '请输入账号和密码。'
    return
  }
  submitting.value = true
  try {
    await authStore.loginWithPassword(form.account.trim(), form.password)
    const role = authStore.user?.role
    if (!role) return
    const redirect = router.currentRoute.value.query.redirect
    const target = typeof redirect === 'string' && /^\/(?![\\/])/.test(redirect)
      ? router.resolve(redirect) : null
    await router.replace(target?.meta.roleCodes?.includes(role) && !target.meta.demoOnly
      ? target.fullPath : defaultRouteByRole[role])
  } catch (error) {
    notice.value = error instanceof Error ? error.message : '登录失败，请检查账号密码。'
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <AuthLayout>
    <section class="login-card" :class="{ 'login-card--demo': demoMode }" aria-labelledby="login-title">
      <h2 id="login-title">登录评审平台</h2>
      <p class="login-card__intro">{{ demoMode ? '按身份来源选择登录方式' : '请使用学校或平台分配的账号登录' }}</p>

      <LoginChannelTabs v-if="demoMode" v-model="activeChannel" />

      <form
        v-if="activeChannel === 'platform'"
        id="login-panel-platform"
        class="login-form"
        :role="demoMode ? 'tabpanel' : undefined"
        :aria-labelledby="demoMode ? 'login-tab-platform' : 'login-title'"
        @submit.prevent="submitFormalLogin"
      >
        <label>
          <span>账号</span>
          <input v-model="form.account" autocomplete="username" placeholder="请输入账号" />
        </label>
        <label>
          <span>密码</span>
          <input
            v-model="form.password"
            type="password"
            autocomplete="current-password"
            placeholder="请输入密码"
          />
        </label>
        <button class="login-form__submit" type="submit" :disabled="submitting">
          {{ submitting ? '登录中…' : '登录' }}
        </button>
        <p v-if="notice" class="login-form__notice" role="status">{{ notice }}</p>
      </form>

      <SchoolIdentityPanel v-else-if="activeChannel === 'school'" />
      <InvitationActivationPanel v-else />

      <details v-if="!demoMode" class="login-help">
        <summary>忘记密码？</summary>
        <ul>
          <li><strong>学生、导师</strong>联系本校审核员。</li>
          <li><strong>学校审核员</strong>联系系统管理员。</li>
          <li><strong>评审专家</strong>联系平台运营人员，由其转交核验。</li>
          <li><strong>平台运营人员和系统管理员</strong>联系运维负责人。</li>
        </ul>
        <p>请通过指定渠道核实身份，不要发送密码。</p>
      </details>

      <section v-if="props.demoMode" class="demo-entry" aria-label="演示角色入口">
        <div class="demo-entry__heading">
          <span>甲方演示模式</span>
          <small>无需账号，选择角色进入固定演示场景</small>
        </div>
        <div class="demo-entry__grid">
          <button
            v-for="item in demoRoles"
            :key="item.role"
            type="button"
            :data-demo-role="item.role"
            @click="startDemo(item.role)"
          >
            <strong>{{ item.label }}</strong>
            <small>{{ item.note }}</small>
          </button>
        </div>
      </section>
    </section>
  </AuthLayout>
</template>

<style scoped>
.login-card {
  width: min(100%, 25rem);
}

.login-card--demo {
  width: min(100%, 34rem);
}

.login-card h2 {
  margin: 0;
  color: var(--color-text-strong);
  font-family: var(--font-display);
  font-size: 1.75rem;
  font-weight: 700;
  line-height: 1.4;
}

.login-card__intro {
  margin: 0.375rem 0 1.75rem;
  color: var(--color-text-secondary);
  font-size: 0.875rem;
  line-height: 1.65;
}

.login-form {
  display: grid;
  gap: 1.125rem;
}

.login-form label {
  display: grid;
  gap: 0.5rem;
}

.login-form label span {
  color: var(--color-text-primary);
  font-size: 0.875rem;
  font-weight: 550;
}

.login-form input {
  width: 100%;
  height: var(--control-height-touch);
  padding: 0 0.75rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text-primary);
  transition: border-color var(--duration-fast);
}

.login-form input::placeholder {
  color: var(--color-text-tertiary);
  opacity: 1;
}

.login-form input:hover {
  border-color: var(--color-border-hover);
}

.login-form input:focus-visible {
  border-color: var(--color-focus);
  outline-offset: 0;
}

.login-form__submit {
  min-height: var(--control-height-touch);
  margin-top: 0.375rem;
  border: 1px solid var(--color-primary);
  border-radius: var(--radius-sm);
  background: var(--color-primary);
  color: var(--color-text-inverse);
  font-weight: 600;
  cursor: pointer;
  transition: border-color var(--duration-fast), background-color var(--duration-fast);
}

.login-form__submit:enabled:hover {
  border-color: var(--color-primary-hover);
  background: var(--color-primary-hover);
}

.login-form__submit:enabled:active {
  border-color: var(--color-primary-active);
  background: var(--color-primary-active);
}

.login-form__submit:disabled {
  opacity: 0.6;
  cursor: default;
}

.login-form__notice {
  margin: 0;
  padding: 0.625rem 0.75rem;
  border: 1px solid var(--color-status-warning-border);
  border-radius: var(--radius-sm);
  background: var(--color-status-warning-bg);
  color: var(--color-status-warning-fg);
  font-size: 0.8125rem;
  line-height: 1.6;
}

.login-help {
  margin-top: 0.75rem;
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
  line-height: 1.7;
}

.login-help summary {
  width: fit-content;
  margin-left: auto;
  color: var(--color-primary);
  line-height: 2rem;
  cursor: pointer;
}

.login-help summary:hover {
  color: var(--color-primary-active);
}

.login-help ul {
  display: grid;
  gap: 0.25rem;
  margin: 0.5rem 0;
  padding: 0.75rem 0 0;
  border-top: 1px solid var(--color-border);
  list-style: none;
}

.login-help strong { margin-right: .4em; color: var(--color-text-primary); font-weight: 600; }
.login-help p { margin: 0; }

.demo-entry {
  margin-top: 1.75rem;
  padding-top: 1.25rem;
  border-top: 1px solid var(--color-border);
}

.demo-entry__heading {
  display: flex;
  gap: 0.5rem;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 0.75rem;
}

.demo-entry__heading span {
  color: var(--color-text-strong);
  font-size: 0.875rem;
  font-weight: 600;
}

.demo-entry__heading small,
.demo-entry__grid small {
  color: var(--color-text-secondary);
  font-size: 0.75rem;
}

.demo-entry__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.5rem;
}

.demo-entry__grid button {
  display: grid;
  gap: 0.125rem;
  padding: 0.625rem 0.75rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text-primary);
  font-size: 0.875rem;
  text-align: left;
  cursor: pointer;
  transition: border-color var(--duration-fast), background-color var(--duration-fast);
}

.demo-entry__grid button:hover {
  border-color: var(--color-border-hover);
  background: var(--color-primary-50);
}

@media (max-width: 480px) {
  .demo-entry__heading {
    align-items: flex-start;
    flex-direction: column;
  }

  .demo-entry__grid {
    grid-template-columns: 1fr;
  }
}
</style>
