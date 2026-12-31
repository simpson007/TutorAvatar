# 03｜前端与 TalkingHead 集成

## 1. 分层原则

前端使用 Vue 3 + TypeScript + Pinia。课程、会话和回合属于业务层；Three.js 场景、音频节点、口型队列和 WebGL 资源由 `AvatarBridge` 独占。业务组件不直接操作 mesh、material、renderer 或骨骼，替换 TalkingHead 版本时不改业务代码。

建议目录：`avatar/` 放 `AvatarBridge`、`QualityManager`、资源注册表；`features/tutor/` 放 `TutorSession`、store 和协议；`components/` 放画布、字幕、引用、步骤卡片和调试面板。

## 2. AvatarBridge 契约

```ts
type Quality = "high" | "medium" | "low" | "static";
type AvatarMood = "neutral" | "thinking" | "encouraging" | "celebrating";
type AllowedGesture = "point_to_board" | "handup" | "nod";

interface AvatarBridge {
  init(container: HTMLElement, profile: AvatarProfile): Promise<void>;
  beginSpeech(streamId: string, mood: AvatarMood): Promise<void>;
  pushAudio(frame: AudioFrame): void;
  endSpeech(streamId: string): void;
  interrupt(streamId?: string): void;
  setMood(mood: AvatarMood): void;
  playGesture(gesture: AllowedGesture): void;
  setQuality(level: Quality): Promise<void>;
  getStats(): AvatarStats;
  dispose(): Promise<void>;
}
```

业务到上游 API 的映射：

| 业务事件 | TalkingHead 调用 |
|---|---|
| 首次启用语音或配置变化 | `streamStart()`；同配置的下一回合复用流式会话 |
| 音频、words、viseme 分片 | `streamAudio()` |
| 收齐最后一帧 | `streamNotifyEnd()`，只表示不再输入音频 |
| 本地播放结束 | `onAudioEnd` 回调，当前回合才退出播放态 |
| 学生打断 | `streamInterrupt()`，清空字幕和一次性动作 |
| 结束会话/切换模型 | `streamStop()` 后释放资源 |
| 情绪 | `setMood()` |
| 手势 | `playGesture()`；复杂课件动作才用受控的 `playPose()` / `playAnimation()` |

为便于测量和释放资源，在 fork 中补充 `getDebugStats()` 和 `dispose()`。`playAnimation(url)` 的 URL 必须由资源 ID 映射，不能由模型直接生成。

## 3. 状态与消息处理

Pinia 只保留三类状态：`connection`（idle/connecting/open/reconnecting）、`turn`（idle/listening/retrieving/speaking/interrupted/failed）、`avatar`（loading/ready/degraded/error）。WebSocket 消息先做运行时校验，再进入 reducer。

必须保证：

1. 只接受当前 `turn_id` 的文本、动作、音频和 viseme；
2. `tts.start` 创建播放 `stream_id`，不能复用；
3. 音频与 viseme 按 `seq` 排序，发现缺口进入重连，不跳播；
4. `turn.completed` 只确认服务端结果已提交；若音频仍在播放，保留字幕与打断按钮直至播完；
5. 本地执行“停止播放”后才发送 `user.interrupt`。

## 4. 流式音频与口型

服务端发送 PCM 16bit LE 音频以及 `words/wtimes/wdurations` 或 `visemes/vtimes/vdurations`。Bridge 将其映射到 `streamAudio()`。时间轴采用“累计样本数 ÷ 采样率”，不以消息到达时间计算口型。

收到 `tts.start` 后绑定新流并记录采样率；二进制帧先校验头部、长度和序号，再解码。时间标记随对应音频入队；中文默认使用供应商映射后的 viseme，词时间戳供 DOM 字幕使用，不假定上游内置中文口型模块。收到 `tts.end` 且末帧已送入播放器后调用 `streamNotifyEnd()`。

按[上游 README 附录 G](https://github.com/met4citizen/TalkingHead#readme)，同一时刻只有一个播放流。自然结束前提前送入下一回合会撤销结束通知。主动打断时先使旧播放代次失效，再立即调用 `streamInterrupt()` 并清队列；迟到帧和旧代次回调均丢弃。验收时令 A 的尾音比 `turn.completed` 晚 500ms，分别检查自然播完、主动切到 B 两条路径，确保 A 的结束事件不会清除 B 的字幕。

浏览器要求用户手势后才能播放音频。页面必须有“开始学习”按钮，在点击回调中创建或恢复 `AudioContext` 并启动 TalkingHead；不能假设刷新后音频上下文已经运行。后台标签页恢复可见时再次检查音频状态。

## 5. 界面分层

- 3D 画布：数字人、灯光、场景和待机动画；
- DOM 字幕层：可关闭、复制、键盘操作和屏幕阅读器读取；
- 引用侧栏：文档名、页码/章节、原文和分数；
- 步骤卡片：数学步骤、要点和题目，由结构化课堂事件驱动；
- 调试面板：WS、Turn、音频队列、欠载、FPS、Draw Call、纹理数量和显存估算。

字幕和卡片不绘制进 WebGL，避免为了改文字重绘 3D 画布，也保留可访问性。

## 6. 质量分级与资源生命周期

| 档位 | 像素比上限 | 帧率上限 | 效果 | 适用场景 |
|---|---|---:|---|---|
| high | 2 | 60 | 阴影/轻量后处理 | 中档桌面设备 |
| medium | 1.25 | 60/30 | 关闭重效果 | 移动端或桌面降档 |
| low | 1 | 30 | 关闭阴影/后处理 | 低端设备 |
| static | — | — | 暂停 3D 绘制 | 上下文丢失、资源失败或持续低帧率 |

QualityManager 使用 5 秒窗口、两轮确认和 30 秒冷却避免来回切换。常规换档等待语音间隙；上下文丢失立即降级。阈值与恢复流程见[第 07 章](07-性能与WebGL优化.md)。

WebGL 约束：

- 页面只保留一个活动 context；切换模型先释放旧模型；
- 通过 fork 的调试接口读取 `renderer.info` 的 calls、triangles、geometries、textures；
- 纹理优先 KTX2/Basis，GLB 做 Draco/几何压缩并设加载预算；
- 页面不可见时降低或暂停渲染，恢复时重新同步时钟；
- 路由离开和 HMR 时调用 `dispose()`，释放几何体、材质、纹理、动画、监听、音频节点和 renderer；
- 监听 `webglcontextlost/restored`：丢失时进入 static，恢复后重建场景并保留文本会话。

资源超过首屏预算时先显示占位头像和加载进度，不阻塞课程问答。

## 7. 错误与重连

- 模型失败：静态头像、错误原因和重试按钮；
- TTS 失败：保留字幕，提示“语音暂不可用”；
- WS 断开：停止新动作，指数退避重连，旧回合标记为中断；
- 重连成功：拉取历史，不自动续播旧音频，用户点击“重新回答”才创建新回合；
- 页面卸载：取消请求，停止麦克风、音频播放和渲染循环。

## 8. 验收点

一次点击能启动音频；同一回合的音频和口型按样本时间对齐；打断后 150ms 内 UI 进入停止状态；切换质量不丢失会话；路由切换后 WebGL context 不累积；调试面板数字与浏览器性能记录一致。
