<script setup lang="ts">
import type { Review } from './teaching'
import { Target, ArrowRight } from 'lucide-vue-next'
defineProps<{ data?: Review }>()
defineEmits<{ practice: [] }>()
</script>
<template>
  <section class="practice-summary">
    <div class="top">
      <Target /><b>练习回顾</b
      ><span v-if="data?.total">答对 {{ data.correct }} / {{ data.total }} 次</span>
    </div>
    <template v-if="data?.total">
      <div v-for="row in data.rows" :key="row.skill" class="skill">
        {{ row.skill
        }}<meter min="0" :max="row.total || 1" :value="row.correct" :aria-label="row.skill" />
        <span>{{ row.total ? row.correct + ' / ' + row.total : '未练' }}</span>
      </div>
      <div class="explain">统计最近 30 次作答，重试单独计次，提示与查看答案不计入。</div>
    </template>
    <div v-else class="explain">完成随堂练习后，在这里查看各知识点的作答记录。</div>
    <button @click="$emit('practice')">
      {{ data?.target ? '错题再练 · ' + data.target : '开始练习' }}<ArrowRight />
    </button>
  </section>
</template>
<style scoped>
.practice-summary {
  background: #f4f7ff;
  border: 1px solid #e0e9ff;
  border-radius: 13px;
  padding: 15px;
  margin-bottom: 12px;
}
.top,
.skill {
  display: flex;
  align-items: center;
  gap: 7px;
}
.top svg {
  color: var(--blue);
}
.top span,
.skill span {
  font-size: 12px;
  margin-left: auto;
  color: #4c6181;
}
.skill {
  font-size: 13px;
  margin: 11px 0;
  display: grid;
  grid-template-columns: 8em 1fr 3em;
}
.skill meter {
  width: 100%;
  height: 14px;
  accent-color: #3464ed;
}
.explain {
  font-size: 12px;
  color: #596b88;
  line-height: 1.7;
  margin: 10px 0;
}
.practice-summary button {
  background: #345dec;
  color: white;
  justify-content: center;
  font-size: 13px;
  border-radius: 9px;
  padding: 9px 12px;
}
.practice-summary button svg:last-child {
  margin-left: 0;
  width: 16px;
}
</style>
