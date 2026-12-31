<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount, nextTick, watch } from 'vue'
import {
  Mic,
  MicOff,
  Play,
  Pause,
  SkipForward,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Captions,
  History,
  Settings2,
  BookOpen,
  BookMarked,
  MessagesSquare,
  Send,
  ArrowUpRight,
  ChevronRight,
  Check,
  X,
  Trash2,
  AudioLines,
  RotateCcw,
  ScanFace,
  ListVideo,
  Activity,
  Square,
  Lightbulb,
  GraduationCap,
  LoaderCircle,
  RefreshCcw,
} from 'lucide-vue-next'
import ComparisonBoard from './ComparisonBoard.vue'
import TeachingTrace from './TeachingTrace.vue'
import PracticeSummary from './PracticeSummary.vue'
import type { Teaching, Review } from './teaching'
import LibraryDialog from './LibraryDialog.vue'
import { startTurn, type Citation, type Comparison } from './realtime'
import { startMic, type VoicePhase } from './voice/mic'
import { AvatarBridge } from './avatar/Bridge'
import { RATE, subtitle, type Clip } from './avatar/signal'

const bridge = new AvatarBridge()
const mount = ref<HTMLElement>(),
  stage = ref<HTMLElement>(),
  thread = ref<HTMLElement>(),
  dialog = ref<HTMLDialogElement>()
const modal = ref<'settings' | 'history' | 'clear'>('history')
const clips = ref<Clip[]>([]),
  chapter = ref(0),
  playing = ref(false),
  current = ref(0),
  sample = ref(0)
const status = ref<'loading' | 'ready' | 'fallback'>('loading'),
  error = ref(''),
  muted = ref(false),
  cc = ref(true),
  closeUp = ref(false)
const full = ref(false),
  meter = ref(false),
  stats = ref<ReturnType<typeof bridge.stats>>(null)
const suggestions = computed(() =>
  live.value && book.value
    ? ['为什么小数末尾可以补零？', '比较小数时先看哪一位？', '出一道题考考我']
    : live.value
      ? ['0.08 和 0.8 谁更大？', '生活中哪里会用到小数？', '出一道题考考我']
      : ['小数位数越多就越大吗？', '为什么可以在末尾补零？', '出一道题考考我'],
)
const titles = ['对齐小数点', '从高位逐位比较', '在末尾补零验证']
const intro = '你好，我是小知老师。今天我们一起学习小数的大小比较。学习中有疑问，随时打断我吧！'
type Message = Teaching & {
  citation?: Citation
  quiz?: number
  engine?: string
  complete?: boolean
  note?: string
  who: 'teacher' | 'me'
  text: string
  clip?: number
  chapter?: number
}
function stored<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem('ta.' + key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}
function save(key: string, v: unknown) {
  try {
    localStorage.setItem('ta.' + key, JSON.stringify(v))
  } catch {
    /* private browsing */
  }
}
const messages = ref<Message[]>(stored('messages', [])),
  finished = ref<number[]>(stored('finished', [])),
  input = ref(''),
  asking = ref(false)
const available = ref(false),
  live = ref(false),
  active = ref(false),
  liveCaption = ref('')
const board = ref<Comparison | null>(null)
const review = ref<Review | undefined>(stored('practice', undefined))
const inPractice = computed(() => {
  const last = messages.value.at(-1)
  return live.value && (last?.task || last?.review || last?.engine === labels.solution)
})
function updateReview(value?: Review) {
  review.value = value
  save('practice', value ?? null)
}
function practiceAgain() {
  dialog.value?.close()
  selectMode(true)
  void ask(review.value?.target ? '错题再练' : '开始练习')
}
function restoreTask() {
  const last = messages.value.at(-1)
  if (live.value && last?.complete && last.task)
    board.value = { ...last.task, sign: '?', hint: last.engine !== labels.exercise }
}
const shelf = ref<InstanceType<typeof LibraryDialog>>()
const hasLibrary = ref(false),
  book = ref(false),
  syncNotice = ref('')
let sessionId = stored('session', crypto.randomUUID())
save('session', sessionId)
const turnsUrl = () => '/api/v1/sessions/' + sessionId + '/turns'
const libraryHeaders = { 'X-Tutor': 'classroom' }
const labels: Record<string, string> = {
  decimal: '数位计算',
  course: '课件讲解',
  qwen: '本地 Qwen',
  rag: '教材检索 · Qwen',
  missing: '未找到依据',
  unavailable: '工具暂不可用',
  exercise: '随堂练习',
  hint: '思路提示',
  retry: '再试一次',
  correct: '回答正确',
  solution: '解题过程',
}
function study(value: boolean) {
  micOff()
  cancelQuestion()
  stop()
  selectMode(true)
  book.value = value
  save('book', value)
}
async function restore() {
  syncNotice.value = ''
  try {
    const r = await fetch(turnsUrl(), { headers: libraryHeaders })
    if (!r.ok) throw Error()
    const rows = await r.json()
    if (!rows.length) {
      syncNotice.value = '本机数据库暂无已完成的问答。'
      return
    }
    if (messages.value.length) return
    for (const { question, response } of rows) {
      if (response.review) updateReview(response.review)
      messages.value.push(
        { who: 'me', text: question },
        { ...response, who: 'teacher', complete: true, engine: labels[response.engine] },
      )
    }
    restoreTask()
    save('messages', messages.value)
    scroll()
    dialog.value?.close()
  } catch {
    syncNotice.value = '恢复失败，请检查教材库连接。'
  }
}
let interrupt: (() => void) | undefined
const voiceReady = ref(false),
  phase = ref<VoicePhase>('off'),
  micNote = ref(''),
  preview = ref(''),
  volume = ref(0)
const micOn = computed(() => phase.value !== 'off')
const micText = {
  off: '语音对话',
  opening: '等待授权',
  listening: '正在听',
  speech: '正在收音',
  decoding: '识别中',
}
let releaseMic: (() => void) | undefined
function micOff() {
  releaseMic?.()
  releaseMic = undefined
}
function cancelPendingVoice() {
  if (phase.value === 'speech' || phase.value === 'decoding' || phase.value === 'opening') micOff()
}
function toggleMic() {
  if (micOn.value) {
    micOff()
    return
  }
  if (input.value.trim()) {
    micNote.value = '先发送或清空草稿，再开启语音。'
    return
  }
  void bridge.unlock().catch(() => {})
  releaseMic = startMic({
    state(value, message) {
      phase.value = value
      micNote.value = message ?? ''
      bridge.setListening(value === 'speech' || value === 'decoding')
    },
    level(value) {
      volume.value = value
    },
    preview(value) {
      preview.value = value
    },
    interrupt() {
      cancelQuestion()
      stop()
    },
    question(text) {
      void ask(text)
    },
  })
}
function openShelf() {
  micOff()
  shelf.value?.open()
}
function selectMode(value: boolean) {
  if (value === live.value) return
  micOff()
  live.value = value
  board.value = null
  cancelQuestion()
  stop()
  save('live', live.value)
}
function askLocal(text: string) {
  const history = messages.value
    .flatMap((m, i, all) => {
      const prev = all[i - 1]
      return m.complete && m.who === 'teacher' && prev?.who === 'me'
        ? [{ q: prev.text, a: m.text.slice(0, 800) }]
        : []
    })
    .slice(-3)
  const quiz = messages.value.at(-2)?.quiz
  messages.value.push({ who: 'teacher', text: '' })
  const reply = messages.value.at(-1)!
  active.value = true
  interrupt = startTurn(
    bridge,
    sessionId,
    text,
    history,
    {
      scope: book.value ? 'book' : 'ai',
      quiz,
      persist: hasLibrary.value,
      attempts: review.value?.attempts ?? [],
    },
    {
      citation(value) {
        reply.citation = value
      },
      engine(value, comparison, quiz, meta) {
        Object.assign(reply, meta)
        reply.quiz = quiz
        board.value =
          comparison ?? (meta.task ? { ...meta.task, sign: '?', hint: value !== 'exercise' } : null)
        reply.engine = labels[value] ?? '课堂问答'
      },
      append(value) {
        reply.text += value
        scroll()
      },
      caption(value) {
        liveCaption.value = value
      },
      degraded() {
        reply.note = '语音不可用，已转为文字'
      },
      completed(persisted) {
        if (hasLibrary.value && !persisted)
          reply.note = [reply.note, '仅保存在浏览器'].filter(Boolean).join(' · ')
        reply.complete = true
        if (reply.review) updateReview(reply.review)
        asking.value = false
        save('messages', messages.value.slice(-60))
        scroll()
      },
      stopped(reason) {
        interrupt = undefined
        if (reason !== 'finished') board.value = null
        active.value = asking.value = false
        if (!reply.complete) {
          reply.note = reason === 'failed' ? '本地答疑连接失败，请重试或切到课件模式。' : '已打断'
        }
        save('messages', messages.value.slice(-60))
        scroll()
      },
    },
  )
}
const focusAnswer = ref<number | null>(null)
const clip = computed(() => clips.value[current.value]),
  total = computed(() => clip.value?.samples || 1)
const progress = computed(() => (100 * sample.value) / total.value)
const caption = computed(() => (clip.value ? subtitle(clip.value, sample.value) : ''))
const hh = (n: number) => '00:' + String(Math.floor(n / RATE)).padStart(2, '0')
const rows = computed(() =>
  chapter.value !== 2
    ? [
        ['3', '.', '1', '4'],
        ['3', '.', '2', ''],
      ]
    : [
        ['3', '.', '1', '4'],
        ['3', '.', '2', '0'],
      ],
)
const questions = computed(() => messages.value.filter((m) => m.who === 'me'))
const waitMessage = ref('')
let timer = 0,
  pending: AbortController | undefined
function cancelQuestion() {
  interrupt?.()
  pending?.abort()
  asking.value = false
}
function stop() {
  interrupt?.()
  if (playing.value) sample.value = Math.min(total.value, bridge.stop())
  playing.value = false
}
function play(id: number, from = 0) {
  cancelPendingVoice()
  cancelQuestion()
  stop()
  board.value = null
  error.value = ''
  const target = clips.value[id]
  if (!target) {
    error.value = '课件尚未就绪，请检查本地服务。'
    return
  }
  current.value = id
  sample.value = from >= target.samples ? 0 : from
  playing.value = true
  void bridge
    .play(
      target,
      sample.value,
      (n) => (sample.value = n),
      () => {
        playing.value = false
        sample.value = target.samples
        if (id < 3 && !finished.value.includes(id)) {
          finished.value.push(id)
          save('finished', finished.value)
        }
      },
    )
    .catch(() => {
      playing.value = false
      error.value = '播放失败，请检查本机音频权限或重新播放。'
    })
}
function toggle() {
  if (active.value || playing.value) stop()
  else play(current.value, sample.value)
}
function choose(id: number) {
  chapter.value = id
  focusAnswer.value = null
  play(id)
}
function openLesson(id: number) {
  dialog.value?.close()
  choose(id)
}
function resetProgress() {
  finished.value = []
  save('finished', [])
}
function seek(e: Event) {
  const n = Number((e.target as HTMLInputElement).value)
  if (playing.value) play(current.value, n)
  else sample.value = n
}
function replay(m: Message, i: number) {
  if (m.clip === undefined) return
  focusAnswer.value = i
  play(m.clip)
}
function scroll() {
  void nextTick(() => {
    if (thread.value) thread.value.scrollTop = thread.value.scrollHeight
  })
}
async function ask(text: string) {
  text = text.trim()
  if (!text || (asking.value && !live.value)) return
  cancelPendingVoice()
  cancelQuestion()
  error.value = ''
  stop()
  board.value = null
  void bridge.unlock().catch(() => {})
  input.value = ''
  asking.value = true
  focusAnswer.value = null
  messages.value.push({ who: 'me', text })
  scroll()
  if (live.value) return askLocal(text)
  const ctl = (pending = new AbortController())
  try {
    const response = await fetch('/api/v1/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: ctl.signal,
    })
    if (!response.ok) throw Error()
    const answer = await response.json()
    if (ctl.signal.aborted) return
    messages.value.push({
      who: 'teacher',
      text: answer.answer,
      clip: answer.clip ?? undefined,
      chapter: answer.chapter ?? undefined,
    })
    if (answer.clip != null) replay(messages.value.at(-1)!, messages.value.length - 1)
  } catch {
    if (!ctl.signal.aborted)
      messages.value.push({ who: 'teacher', text: '本地问答服务未连接，请稍后重试。' })
  } finally {
    if (ctl === pending) asking.value = false
    save('messages', messages.value.slice(-60))
    scroll()
  }
}
async function clear() {
  cancelQuestion()
  stop()
  current.value = chapter.value
  sample.value = 0
  focusAnswer.value = null
  if (hasLibrary.value) {
    try {
      const r = await fetch(turnsUrl(), { headers: libraryHeaders, method: 'DELETE' })
      if (!r.ok) throw Error()
    } catch {
      syncNotice.value = '本机数据库清理失败，请重试。'
      return
    }
  }
  sessionId = crypto.randomUUID()
  save('session', sessionId)
  messages.value = []
  board.value = null
  updateReview()
  save('messages', [])
  dialog.value?.close()
}
function show(type: typeof modal.value) {
  micOff()
  syncNotice.value = ''
  modal.value = type
  dialog.value?.showModal()
}
function resize() {
  full.value = !!document.fullscreenElement
}
async function fullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else if (stage.value?.requestFullscreen) await stage.value.requestFullscreen()
    else full.value = !full.value
  } catch {
    full.value = !full.value
  }
}
function escape(e: KeyboardEvent) {
  if (e.key === 'Escape' && !document.fullscreenElement) full.value = false
}
watch(muted, (v) => bridge.setVolume(v ? 0 : 1))
watch(closeUp, (v) => bridge.view(v))
async function load() {
  error.value = ''
  try {
    const r = await fetch('/api/v1/lesson')
    if (!r.ok) throw Error()
    const lesson = await r.json()
    voiceReady.value = lesson.voice
    clips.value = lesson.clips
    available.value = lesson.mode === 'local'
    const mode = new URLSearchParams(location.search).get('mode')
    hasLibrary.value = lesson.library && available.value
    live.value = available.value && (mode ? ['ai', 'book'].includes(mode) : stored('live', true))
    book.value = hasLibrary.value && (mode ? mode === 'book' : stored('book', false))
    restoreTask()
  } catch {
    error.value = '课件未连接，请启动 API 并生成本地语音。'
  }
}
onMounted(async () => {
  document.addEventListener('fullscreenchange', resize)
  document.addEventListener('keydown', escape)
  timer = window.setInterval(() => {
    stats.value = bridge.stats()
  }, 700)
  void load()
  scroll()
  const lost = () => {
    if (active.value) interrupt?.()
    status.value = 'fallback'
    playing.value = false
    waitMessage.value = '3D 不可用 · 语音模式'
  }
  try {
    await bridge.mount(mount.value!, lost, () => {
      status.value = 'ready'
      waitMessage.value = ''
      bridge.view(closeUp.value)
    })
    status.value = 'ready'
    bridge.view(closeUp.value)
  } catch (e) {
    console.warn(e)
    lost()
  }
})
onBeforeUnmount(() => {
  micOff()
  clearInterval(timer)
  cancelQuestion()
  bridge.dispose()
  document.removeEventListener('fullscreenchange', resize)
  document.removeEventListener('keydown', escape)
})
</script>

<template>
  <header>
    <nav class="wrap">
      <div class="brand"><img src="/mark.svg" alt="" />知屿课堂</div>
      <div class="navtools">
        <button @click="show('history')"><History />学习记录</button
        ><button @click="show('settings')"><Settings2 />课堂设置</button
        ><span class="user"><GraduationCap /></span>
      </div>
    </nav>
  </header>
  <main class="wrap">
    <div class="heading">
      <div>
        <div class="crumb">
          <BookOpen />小学数学 <ChevronRight />四年级下册 <ChevronRight />第四单元
        </div>
        <h1>小数的大小比较</h1>
      </div>
      <div class="step">
        学习进度 <b>{{ finished.length }} / 3</b
        ><i v-for="n in 3" :key="n" :class="{ passed: finished.includes(n - 1) }"></i>
      </div>
    </div>
    <div class="workspace">
      <div class="left">
        <section ref="stage" class="stage" :class="{ full }">
          <div class="scene">
            <div ref="mount" class="avatar"></div>
            <div v-if="status !== 'ready'" class="placeholder">
              <img src="/mark.svg" alt="" /><span>{{ waitMessage || '正在载入小知老师…' }}</span>
            </div>
            <span class="teacher" :class="status"><i></i>小知老师</span>
            <div class="float-tools">
              <button
                aria-label="切换近景"
                :aria-pressed="closeUp"
                title="切换近景"
                @click="closeUp = !closeUp"
              >
                <ScanFace /></button
              ><button
                aria-label="渲染数据"
                :aria-pressed="meter"
                title="渲染数据"
                @click="meter = !meter"
              >
                <Activity />
              </button>
            </div>
            <aside v-if="meter" class="meter">
              <b>WebGL · {{ status }}{{ stats?.fixed ? ' · 固定画质' : '' }}</b
              ><span v-if="stats"
                >{{ stats.fps ?? '–' }} FPS · 帧间 P95
                {{ stats.renderIntervalP95Ms.toFixed(1) }} ms<br />
                主线程提交 P95 {{ stats.renderCallP95Ms.toFixed(1) }} ms ·
                {{ stats.sampleFrames }} 帧/60秒<br />
                {{ stats.asset }} · 首帧 {{ stats.initialMs || '–' }} ms · DPR
                {{ stats.ratio.toFixed(2) }}×<br />
                绘制 {{ stats.calls }} · 三角形 {{ stats.triangles.toLocaleString() }}<br />
                几何体 {{ stats.geometries }} · 纹理 {{ stats.textures }} · 纹理估算
                {{ stats.estimatedTextureMiB }} MiB<br />
                绘制缓冲 {{ stats.bufferWidth }}×{{ stats.bufferHeight }}</span
              ><span v-else>等待渲染数据</span>
            </aside>
            <ComparisonBoard v-if="board" :data="board" />
            <div v-else class="board">
              <div class="lessonLabel">
                <span>{{ active ? '课件例题' : '例题 01' }}</span> 比一比，谁更大？
              </div>
              <div class="equation">
                3.14
                <em :class="{ solved: chapter !== 0 }">{{ chapter === 0 ? '?' : '&lt;' }}</em> 3.{{
                  chapter === 2 ? '20' : '2'
                }}
              </div>
              <div class="digits" :class="'step' + chapter">
                <div
                  v-for="(name, i) in ['个位', '', '十分位', '百分位']"
                  :key="i"
                  :class="'col col' + i"
                >
                  <small>{{ name }}</small><strong
                    v-for="(row, j) in rows"
                    :key="j"
                    :class="{ blank: !row[i] }"
                    >{{ row[i] }}</strong
                  >
                </div>
              </div>
              <p>
                <Lightbulb />{{
                  [
                    '先把两个数的小数点对齐',
                    '十分位上 1 < 2，所以 3.14 < 3.2',
                    '小数末尾补零，大小不变',
                  ][chapter]
                }}
              </p>
            </div>
            <div v-if="cc && liveCaption" class="caption live-caption">{{ liveCaption }}</div>
            <div v-else-if="cc && playing && caption" class="caption">{{ caption }}</div>
            <button v-if="error" class="error" @click="clip ? toggle() : load()">
              <RefreshCcw />{{ error }} 重试
            </button>
          </div>
          <div class="controls">
            <button
              class="primary"
              @click="toggle"
              :disabled="!clip"
              :aria-label="active ? '打断答疑' : playing ? '暂停' : '播放'"
              :title="active ? '打断答疑' : playing ? '暂停' : '播放'"
            >
              <component :is="active ? Square : playing ? Pause : Play" fill="currentColor" />
            </button>
            <button
              :disabled="!clip"
              @click="choose((chapter + 1) % 3)"
              aria-label="下一节"
              title="下一节"
            >
              <SkipForward fill="currentColor" />
            </button>
            <span v-if="active" class="voice-status"
              ><AudioLines />随堂答疑 ·
              {{ liveCaption ? '正在朗读' : asking ? '正在回答' : '等待语音' }}</span
            >
            <span v-else class="time"
              >{{ hh(sample) }} <span>/ {{ hh(total) }}</span></span
            >
            <input
              v-if="!active"
              type="range"
              min="0"
              :max="total"
              :value="sample"
              :disabled="!clip || active"
              :style="{ '--p': progress + '%' }"
              @input="seek"
              aria-label="播放进度"
            />
            <button
              @click="muted = !muted"
              :aria-label="muted ? '取消静音' : '静音'"
              :title="muted ? '取消静音' : '静音'"
            >
              <component :is="muted ? VolumeX : Volume2" />
            </button>
            <button :aria-pressed="cc" @click="cc = !cc" aria-label="字幕" title="字幕">
              <Captions />
            </button>
            <button @click="fullscreen" aria-label="全屏" title="全屏">
              <component :is="full ? Minimize : Maximize" />
            </button>
          </div>
        </section>
        <section class="chapters">
          <h2><ListVideo />课程目录</h2>
          <div class="lesson-grid">
            <button
              v-for="(title, i) in titles"
              :key="i"
              class="lesson"
              :class="{ selected: chapter === i }"
              @click="choose(i)"
            >
              <div :class="'num n' + i">
                <Check v-if="finished.includes(i)" /><span v-else>0{{ i + 1 }}</span>
              </div>
              <div>
                <b>{{ title }}</b><small v-if="current === i && playing"><AudioLines />讲解中</small
                ><small v-else>{{ hh(clips[i]?.samples || 0) }}</small>
              </div>
            </button>
          </div>
        </section>
      </div>
      <section class="chat">
        <div class="chat-head">
          <h2><MessagesSquare />课堂问答</h2>
          <div class="mode" v-if="available" role="group" aria-label="问答模式">
            <button
              v-for="opt in [false, true]"
              :key="String(opt)"
              :aria-pressed="live === opt"
              @click="selectMode(opt)"
            >
              {{ opt ? '本地 AI' : '课件' }}
            </button>
          </div>
          <button
            title="清空对话"
            aria-label="清空对话"
            :disabled="!messages.length"
            @click="show('clear')"
          >
            <Trash2 />
          </button>
        </div>
        <div class="book-row" v-if="hasLibrary && live">
          <button @click="openShelf"><BookMarked />教材库<ChevronRight /></button>
          <label
            >依据教材回答<input type="checkbox" :checked="book" @change="study(!book)"
          /></label>
        </div>
        <div class="messages" ref="thread">
          <article class="welcome">
            <img src="/mark.svg" alt="" />
            <div>
              <b>小知老师</b>
              <p>{{ intro }}</p>
            </div>
          </article>
          <article v-for="(m, i) in messages" :key="i" :class="m.who">
            <p v-if="m.text">{{ m.text }}</p>
            <small class="source" v-if="m.engine || m.note">{{
              [m.engine, m.note].filter(Boolean).join(' · ')
            }}</small>
            <details v-if="m.citation && m.text" class="citation">
              <summary><BookOpen />{{ m.citation.title }} · {{ m.citation.locator }}</summary>
              <blockquote>{{ m.citation.quote }}</blockquote>
            </details>
            <TeachingTrace
              v-if="m.trace?.length"
              :trace="m.trace"
              @toggle="i === messages.length - 1 && scroll()"
            />
            <div
              class="exercise"
              v-if="live && m.quiz != null && i === messages.length - 1 && m.text"
            >
              <button
                v-for="ans in ['大于', '等于', '小于', '给个提示', '查看答案']"
                :key="ans"
                :disabled="!!m.review && !m.complete && asking"
                @click="ask(ans)"
              >
                {{ ans }}
              </button>
            </div>
            <div
              class="exercise"
              v-if="
                live &&
                i === messages.length - 1 &&
                m.complete &&
                m.review?.target &&
                m.engine !== labels.exercise
              "
            >
              <button @click="practiceAgain"><RotateCcw :size="14" />错题再练</button>
            </div>
            <div v-if="m.clip != null" class="refs">
              <button @click="focusAnswer === i && playing ? stop() : replay(m, i)">
                <component :is="focusAnswer === i && playing ? Square : AudioLines" />{{
                  focusAnswer === i && playing ? '停止' : '朗读'
                }}
              </button>
              <button v-if="m.chapter != null" @click="choose(m.chapter)">
                <BookOpen />第 {{ m.chapter + 1 }} 节
              </button>
            </div>
          </article>
          <button
            v-if="!live && messages.at(-1)?.clip === 5"
            class="answerBtn"
            @click="ask('看答案')"
          >
            查看答案 <ChevronRight />
          </button>
          <div v-if="active" class="turn-status" role="status">
            <AudioLines v-if="liveCaption" /><LoaderCircle v-else class="spinner" />
            {{ liveCaption ? '正在朗读' : messages.at(-1)?.text ? '正在准备语音' : '正在思考' }}
          </div>
          <LoaderCircle v-else-if="asking" class="spinner" />
        </div>
        <div class="askBox">
          <div v-if="inPractice" class="practice-tools">
            <button @click="show('history')"><History />练习回顾</button>
            <button @click="ask('换一题')"><RefreshCcw />换一题</button>
          </div>
          <template v-else>
            <div class="prompt-title">试着问问</div>
            <button class="suggestion" v-for="q in suggestions" :key="q" @click="ask(q)">
              {{ q }}<ArrowUpRight />
            </button>
          </template>
          <form @submit.prevent="ask(input)" :class="{ recording: micOn }">
            <div v-if="micOn" class="listening" role="status">
              <div class="mic-line">
                <span class="meter-bars" aria-hidden="true"
                  ><i
                    v-for="(scale, i) in [0.42, 0.68, 1, 0.8, 0.5]"
                    :key="i"
                    :style="{ height: 4 + scale * (volume * 21 + 3) + 'px' }"
                  ></i
                ></span>
                {{ micText[phase] }} · 停顿后自动发送
              </div>
              <div class="preview">
                {{ preview || micNote || '可以开口打断老师，建议佩戴耳机' }}
              </div>
            </div>
            <textarea
              v-else
              v-model="input"
              @input="micNote = ''"
              placeholder="输入你的问题…"
              aria-label="输入你的问题"
              maxlength="300"
              @keydown.enter="
                (e) => {
                  if (!e.shiftKey && !e.isComposing) {
                    e.preventDefault()
                    ask(input)
                  }
                }
              "
            ></textarea>
            <div class="composer">
              <button type="button" v-if="playing || active" @click="stop">
                <Square fill="currentColor" />打断讲解
              </button>
              <span v-else>{{ micOn ? '仅在本机识别' : 'Enter 发送' }}</span>
              <div class="send-tools">
                <button
                  type="button"
                  v-if="voiceReady"
                  class="microphone"
                  :aria-pressed="micOn"
                  :aria-label="micOn ? '关闭语音对话' : '开启语音对话'"
                  :title="micOn ? '关闭麦克风' : '开启连续语音，停顿自动发送'"
                  @click="toggleMic"
                >
                  <component :is="micOn ? MicOff : Mic" />{{ micOn ? '关闭麦克风' : '语音对话' }}
                </button>
                <button
                  v-if="!micOn"
                  class="primary"
                  type="submit"
                  :disabled="!input.trim() || (asking && !live)"
                  aria-label="发送"
                >
                  <Send />
                </button>
              </div>
            </div>
          </form>
          <small class="note" v-if="!micOn && micNote" role="alert">{{ micNote }}</small>
          <small v-else class="note">{{
            live && book
              ? '教材优先 · 点击出处可核对原文'
              : live
                ? '本机生成 · 支持追问，AI 回答请核对'
                : '课件模式 · 仅支持本课预设问答'
          }}</small>
        </div>
      </section>
    </div>
  </main>
  <LibraryDialog ref="shelf" @study="study(true)" />
  <dialog ref="dialog" @click.self="dialog?.close()">
    <section>
      <div class="chat-head">
        <h2>
          {{ modal === 'settings' ? '课堂设置' : modal === 'clear' ? '清空对话？' : '学习记录' }}
        </h2>
        <button @click="dialog?.close()" aria-label="关闭"><X /></button>
      </div>
      <div class="details" v-if="modal === 'settings'">
        <label>播放声音<input type="checkbox" :checked="!muted" @change="muted = !muted" /></label
        ><label>显示中文字幕<input type="checkbox" v-model="cc" /></label
        ><label>老师近景<input type="checkbox" v-model="closeUp" /></label
        ><label>显示渲染数据<input type="checkbox" v-model="meter" /></label>
        <p>
          TutorAvatar · 本地原型<br />基于 TalkingHead /
          Three.js。中文语音按句合成，口型由拼音和声音强弱估算。{{
            available
              ? '本地 AI 使用 Qwen2.5 1.5B，带入最近三轮完整答疑，部分题目由数位计算或课件解答。'
              : '当前仅安装课件问答。'
          }}
        </p>
        <p v-if="voiceReady">语音识别在本机运行。录音不保存，识别后的问题会进入课堂记录。</p>
        <p v-else>本地语音识别未就绪，当前使用文字提问。</p>
      </div>
      <div class="details" v-else-if="modal === 'clear'">
        <p>
          删除本浏览器{{
            hasLibrary ? '及本机数据库中本次会话' : ''
          }}的课堂对话和练习记录，保留章节进度。
        </p>
        <p v-if="syncNotice">{{ syncNotice }}</p>
        <button class="confirm" @click="clear">确认清空</button>
      </div>
      <div class="details" v-else>
        <PracticeSummary v-if="available" :data="review" @practice="practiceAgain" />
        <p>
          已完成 {{ finished.length }} 节 · 提问 {{ questions.length }} 次<br />{{
            hasLibrary ? '本机数据库保留最近 30 轮完整答疑' : '仅保存在当前浏览器中'
          }}
        </p>
        <button v-if="hasLibrary && !messages.length" @click="restore">恢复本机答疑记录</button>
        <p v-if="syncNotice">{{ syncNotice }}</p>
        <button v-for="(t, i) in titles" :key="t" @click="openLesson(i)">
          <component :is="finished.includes(i) ? Check : Play" />{{ t }}<ChevronRight /></button
        ><button @click="resetProgress"><RotateCcw />重置学习进度</button>
      </div>
    </section>
  </dialog>
</template>
