<script setup lang="ts">
import { computed } from 'vue'
import { Lightbulb } from 'lucide-vue-next'
import type { Comparison } from './realtime'
const props = defineProps<{ data: Comparison }>()
const layout = computed(() => {
  const { left, right } = props.data
  const waiting = props.data.sign === '?'
  const padding = waiting && !props.data.hint ? ' ' : '0'
  const pair = [left, right].map((n) => n.split('.'))
  const width = Math.max(2, ...pair.map(([, fraction]) => fraction?.length || 0))
  const rows = pair.map(([integer, fraction = '']) => [
    String(Number(integer)),
    '.',
    ...fraction
      .padEnd(width, padding)
      .split('')
      .map((d) => d.trim()),
  ])
  const diff = rows[0].findIndex((d, i) => d !== rows[1][i])
  const names = [
    '整数部分',
    '',
    '十分位',
    '百分位',
    '千分位',
    '万分位',
    '十万分位',
    '百万分位',
  ].slice(0, width + 2)
  const scale = Math.min(1, 9 / (left.length + right.length))
  return { rows, diff, names, scale, width, waiting }
})
</script>
<template>
  <div class="board comparison">
    <div class="lessonLabel">
      <span>{{ layout.waiting ? '随堂练习' : '随堂答疑' }}</span> 对齐数位，比一比
    </div>
    <div class="equation" :style="{ fontSize: 5.7 * layout.scale + 'cqw' }">
      {{ data.left }}<em :class="{ solved: !layout.waiting }">{{ data.sign }}</em
      >{{ data.right }}
    </div>
    <div
      class="digits"
      :style="{ gridTemplateColumns: '1.75fr .45fr repeat(' + layout.width + ',1fr)' }"
    >
      <div
        v-for="(name, i) in layout.names"
        :key="i"
        class="col"
        :class="{ different: !layout.waiting && i === layout.diff }"
      >
        <small>{{ name }}</small>
        <strong
          v-for="(row, j) in layout.rows"
          :key="j"
          :class="{ long: row[i].length > 3, blank: !row[i] }"
          >{{ row[i] }}</strong
        >
      </div>
    </div>
    <p>
      <Lightbulb />{{
        layout.waiting
          ? data.hint
            ? '补齐末尾的零，从左向右逐位比较'
            : '先对齐小数点，再选择比较符号'
          : layout.diff < 0
            ? '末尾补齐零后，每个数位都相同'
            : '最先不同的是' + layout.names[layout.diff]
      }}
    </p>
  </div>
</template>
<style scoped>
.different strong {
  background: #dfeaff;
  color: var(--blue);
}
.col small {
  font-size: 1.65cqw;
  line-height: 1.05;
}
.long {
  font-size: 1.65cqw;
}
@media (max-width: 640px) {
  .col small {
    font-size: 2.1cqw;
  }
}
</style>
