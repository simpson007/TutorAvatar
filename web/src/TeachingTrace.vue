<script setup lang="ts">
import { computed } from 'vue'
import { Workflow, ChevronDown } from 'lucide-vue-next'
import { steps, states, type Step } from './teaching'
const props = defineProps<{ trace: Step[] }>()
const elapsed = computed(() => props.trace.reduce((n, s) => n + s.ms, 0))
const duration = (ms: number) =>
  ms < 1 ? '< 1 ms' : ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(2) + ' s'
</script>
<template>
  <details class="trace">
    <summary>
      <Workflow />教学步骤 · {{ trace.length }} 步<span>{{ duration(elapsed) }}</span
      ><ChevronDown />
    </summary>
    <div v-for="step in trace" :key="step.name" :title="step.name">
      <b>{{ step.name.endsWith('_skill') ? '分类' : 'MCP' }}</b>{{ steps[step.name] }}
      <span>{{ states[step.status] }} · {{ duration(step.ms) }}</span>
    </div>
  </details>
</template>
<style scoped>
.trace {
  font-size: 12px;
  color: #50668b;
  margin: 4px 0;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}
.trace summary,
.trace div {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 2px;
}
.trace summary {
  cursor: pointer;
  list-style: none;
  color: #385da5;
}
.trace span {
  margin-left: auto;
  color: #607797;
}
.trace svg {
  width: 15px;
  height: 15px;
}
.trace[open] svg:last-child {
  transform: rotate(180deg);
}
.trace div {
  padding: 7px 9px;
  background: #f4f7fd;
  border-radius: 7px;
  margin-top: 3px;
  flex-wrap: wrap;
}
.trace b {
  color: #315bb7;
  font-size: 10px;
  letter-spacing: 0.4px;
}
</style>
