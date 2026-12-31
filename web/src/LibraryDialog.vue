<script setup lang="ts">
import { ref } from 'vue'
import { FileText, X, UploadCloud, Trash2, BookMarked, LoaderCircle } from 'lucide-vue-next'
const emit = defineEmits<{ study: [] }>()
const dialog = ref<HTMLDialogElement>(),
  picker = ref<HTMLInputElement>()
const items = ref<{ id: string; title: string; parts: number; builtin: boolean }[]>([])
const busy = ref(false),
  notice = ref(''),
  removeId = ref(''),
  failed = ref(false)
const url = '/api/v1/materials'
async function request(path: string, init?: RequestInit) {
  const r = await fetch(path, { ...init, headers: { 'X-Tutor': 'classroom' } })
  if (!r.ok) {
    const msg = (await r.json().catch(() => null))?.detail
    throw new Error(typeof msg === 'string' ? msg : '教材服务暂时不可用。')
  }
  return r.json()
}
async function update(action?: () => Promise<string>) {
  if (busy.value) return
  busy.value = true
  notice.value = removeId.value = ''
  failed.value = false
  try {
    const message = action ? await action() : ''
    items.value = await request(url)
    notice.value = message
  } catch (e) {
    failed.value = true
    notice.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
function upload() {
  const file = picker.value?.files?.[0]
  if (!file) return
  picker.value!.value = ''
  void update(async () => {
    if (file.size > 5 * 1024 ** 2) throw Error('文件大小超过 5 MB。')
    const result = await request(url + '?name=' + encodeURIComponent(file.name), {
      method: 'POST',
      body: file,
    })
    return result.duplicate
      ? '这份资料已经在教材库中。'
      : '导入完成，已索引 ' + result.parts + ' 个片段。'
  })
}
function remove(id: string) {
  if (removeId.value !== id) {
    removeId.value = id
    return
  }
  void update(async () => {
    await request(url + '/' + id, { method: 'DELETE' })
    return '已删除，历史回答保留原文快照。'
  })
}
function study() {
  dialog.value?.close()
  emit('study')
}
defineExpose({
  open() {
    dialog.value?.showModal()
    void update()
  },
})
</script>
<template>
  <dialog ref="dialog" @click.self="dialog?.close()" aria-label="教材库">
    <section>
      <div class="chat-head">
        <h2><BookMarked />教材库</h2>
        <button @click="dialog?.close()" aria-label="关闭"><X /></button>
      </div>
      <div class="shelf">
        <input
          type="file"
          hidden
          ref="picker"
          accept=".md,.txt,.pdf"
          @change="upload"
          aria-label="选择教材"
        />
        <button class="upload" :disabled="busy" @click="picker?.click()">
          <LoaderCircle v-if="busy" class="spinner" /><UploadCloud v-else />
          <b>{{ busy ? '正在处理教材…' : '导入本地讲义' }}</b>
          <small>文字版 PDF、Markdown、TXT · 单份 ≤ 5 MB</small>
        </button>
        <p v-if="notice" :class="{ failed }" role="status">{{ notice }}</p>
        <h3>课堂资料 · {{ items.length }}</h3>
        <div class="files">
          <div class="file" v-for="item in items" :key="item.id">
            <FileText />
            <div>
              <b>{{ item.title }}</b><small
                >{{ item.builtin ? '内置课程' : '本地导入' }} · {{ item.parts }} 个片段</small
              >
            </div>
            <button
              v-if="!item.builtin"
              :disabled="busy"
              @click="remove(item.id)"
              :aria-label="(removeId === item.id ? '确认删除' : '删除') + item.title"
            >
              <span v-if="removeId === item.id">确认删除</span><Trash2 v-else />
            </button>
          </div>
        </div>
        <p>只导入可信、可使用的资料。文字和向量保存在本机，删除资料后历史回答仍保留引用。</p>
        <button class="confirm" :disabled="busy || !items.length" @click="study">
          使用教材提问
        </button>
      </div>
    </section>
  </dialog>
</template>
<style scoped>
dialog {
  width: min(450px, 94%);
  max-height: 90dvh;
  overflow: auto;
}
.shelf {
  padding: 20px;
  font-size: 14px;
}
.upload {
  width: 100%;
  padding: 22px 8px;
  flex-direction: column;
  border-radius: 14px;
  background: #f4f7ff;
  border: 1px dashed #afc5ff;
  color: var(--blue);
}
.upload svg {
  width: 26px;
  height: 26px;
}
small,
p {
  display: block;
  color: var(--sub);
  font-size: 12px;
  line-height: 1.7;
}
h3 {
  font-size: 14px;
  margin: 22px 0 6px;
}
.files {
  max-height: 31vh;
  overflow: auto;
}
.file {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 0;
  border-bottom: 1px solid var(--border);
}
.file > svg {
  color: var(--blue);
}
.file div {
  flex: 1;
  overflow-wrap: anywhere;
}
.file button {
  font-size: 12px;
  padding: 6px;
  color: #7886a1;
}
.failed,
.file button:hover {
  color: #af3a28;
}
.confirm {
  width: 100%;
  color: white;
  background: var(--blue);
  padding: 13px;
  border-radius: 12px;
}
</style>
