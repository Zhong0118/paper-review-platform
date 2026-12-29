<script setup lang="ts">
export interface StudentIdentityView {
  school: string
  college: string
  studentId: string
  studentName: string
  trainingLevel: string
  degreeType: string
  supervisor: string
  batch: string
  deadline: string
}

defineProps<{ identity: StudentIdentityView }>()
</script>

<template>
  <section class="identity-panel" data-student-identity aria-labelledby="identity-title">
    <header>
      <div>
        <h2 id="identity-title">学生与送审批次</h2>
        <p>以下信息由学校维护，学生端仅可核对。</p>
      </div>
    </header>
    <dl>
      <div>
        <dt>学校</dt>
        <dd>{{ identity.school }}</dd>
      </div>
      <div>
        <dt>学院</dt>
        <dd>{{ identity.college }}</dd>
      </div>
      <div>
        <dt>学号</dt>
        <dd>{{ identity.studentId }}</dd>
      </div>
      <div>
        <dt>姓名</dt>
        <dd>{{ identity.studentName }}</dd>
      </div>
      <div>
        <dt>培养层次</dt>
        <dd>{{ identity.trainingLevel }}</dd>
      </div>
      <div>
        <dt>学位类型</dt>
        <dd>{{ identity.degreeType }}</dd>
      </div>
      <div>
        <dt>导师</dt>
        <dd>{{ identity.supervisor }}</dd>
      </div>
      <div>
        <dt>送审批次</dt>
        <dd>{{ identity.batch }}</dd>
      </div>
      <div>
        <dt>提交截止时间</dt>
        <dd>{{ identity.deadline }}</dd>
      </div>
    </dl>
  </section>
</template>

<style scoped>
.identity-panel {
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
}

.identity-panel > header {
  padding: 0.75rem 1rem;
  border-bottom: 1px solid var(--color-border);
}

.identity-panel h2,
.identity-panel p {
  margin: 0;
}

.identity-panel h2 {
  color: var(--color-text-strong);
  font-size: 1rem;
  font-weight: 600;
}

.identity-panel p {
  margin-top: 0.125rem;
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
}

.identity-panel dl {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.75rem 1.5rem;
  margin: 0;
  padding: 1rem;
}

.identity-panel dt {
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
}

.identity-panel dd {
  margin: 0.125rem 0 0;
  color: var(--color-text-primary);
  font-size: 0.875rem;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

@media (max-width: 760px) {
  .identity-panel dl {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
