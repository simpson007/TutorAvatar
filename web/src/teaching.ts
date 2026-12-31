export const steps = {
  qwen_skill: 'Qwen 识别练习意图',
  rule_skill: '匹配指定知识点',
  compare_decimals: '精确比较',
  new_exercise: '选择练习',
  grade_answer: '核对答案与提示',
  review_progress: '分析作答记录',
  search_materials: '检索教材',
}
export const states = {
  ok: '完成',
  hit: '已命中',
  missing: '无匹配',
  unavailable: '未连接',
  fallback: '已改用综合题',
  error: '未完成',
}
export type Step = { name: keyof typeof steps; status: keyof typeof states; ms: number }
export type Attempt = { quiz: number; answer: '<' | '=' | '>' }
export type Review = {
  attempts: Attempt[]
  target: string | null
  total: number
  correct: number
  rows: { skill: string; correct: number; total: number }[]
}
export type Task = { left: string; right: string }
export type Teaching = { trace?: Step[]; review?: Review; task?: Task }
const count = (v: number, max = 30) => Number.isInteger(v) && v >= 0 && v <= max
export function validPair(v: Task) {
  return [v.left, v.right].every(
    (x) => typeof x === 'string' && /^[0-9]{1,6}(?:[.][0-9]{1,6})?$/.test(x),
  )
}
export function teachingMeta({ trace, review, task }: Teaching): Teaching {
  if (
    trace != null &&
    (!Array.isArray(trace) ||
      trace.length > 2 ||
      trace.some(
        (t) =>
          !Object.hasOwn(steps, t.name) ||
          !Object.hasOwn(states, t.status) ||
          !Number.isFinite(t.ms) ||
          t.ms < 0,
      ))
  )
    throw Error('trace')
  if (task != null && (!validPair(task) || 'sign' in task)) throw Error('task')
  if (review != null) {
    const { attempts, rows, target, total, correct } = review
    if (
      !count(total) ||
      !count(correct, total) ||
      !Array.isArray(attempts) ||
      attempts.length !== total ||
      attempts.some((a) => !count(a.quiz, 11) || !['<', '=', '>'].includes(a.answer)) ||
      !Array.isArray(rows) ||
      rows.length !== 3 ||
      rows.some(
        (r) => typeof r.skill !== 'string' || !count(r.total) || !count(r.correct, r.total),
      ) ||
      rows.reduce((n, r) => n + r.total, 0) !== total ||
      rows.reduce((n, r) => n + r.correct, 0) !== correct ||
      (target !== null && !rows.some((r) => r.skill === target && r.correct < r.total))
    )
      throw Error('review')
  }
  return { trace: trace ?? undefined, review: review ?? undefined, task: task ?? undefined }
}
