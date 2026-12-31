# 知屿课堂 · TutorAvatar

基于 Three.js / WebGL 和 AI Agent 的互动式 3D 数字人教学系统。学生可以在讲解中打断老师，追问「为什么 3.2 可以写成 3.20？」，对照数位板书理解答案，再做一道同类题。

[快速启动](#快速启动) · [技术架构](#技术架构) · [WebGL 实测](#webgl-实测) · [完整配置](docs/local-setup.md) · [开源依赖与致谢](#开源依赖与致谢)

![知屿课堂：数字人讲解小数比较，学生在对话区完成随堂练习](reports/agent/classroom.png)

[教材问答与出处](reports/knowledge/book.png) · [分步板书](reports/realtime/comparison.png) · [错题复习](reports/agent/review.png) · [窄屏课堂](reports/agent/mobile.png)

## 快速启动

**v0.7 · macOS 本地单用户原型。** 课件模式无需 API Key 或大语言模型。请先安装 Node.js 22.13+（推荐 24）、npm、[uv](https://docs.astral.sh/uv/) 和 macOS 普通话语音 Tingting。

~~~bash
git clone https://github.com/simpson007/TutorAvatar.git
cd TutorAvatar
./启动知屿课堂.command
~~~

首次启动需联网安装依赖。脚本使用 macOS `say` 生成 8 段本地语音，并启动 FastAPI 和 Vite。已有源码时也可以双击[启动脚本](启动知屿课堂.command)。在终端按 Ctrl+C 停止课堂。

1. 打开[本机课件课堂](http://127.0.0.1:5177/?mode=demo)，播放第一节「对齐小数点」。
2. 讲解时点「为什么可以在末尾补零？」，观察原讲解停止、答疑字幕出现。
3. 点「出一道题考考我」，尝试作答，再查看解析。

课件模式使用预设问答。自由追问、麦克风打断和教材检索需要分别安装本地模型、语音识别和教材库，详见[安装、配置与自测](docs/local-setup.md)。

## 核心功能

| 课堂场景 | 实现方式 | 验证记录 |
| --- | --- | --- |
| 讲解中插话 | WebRTC VAD 检测持续人声，先停播，再由本地 Whisper 转写。只把最终文本送入答疑流程。 | [语音打断](reports/voice/README.md) |
| 数字人回答追问 | WebSocket 传输增量文本与 PCM 音频，按句播放，根据拼音和有声区间估算中文口型。 | [实时答疑](reports/realtime/README.md) |
| 依据教材回答 | 导入 Markdown 或文字版 PDF，通过 BGE 与 pgvector 检索片段，学生可展开引用核对原文。 | [RAG 教材问答](reports/knowledge/README.md) |
| 专项练习与复习 | 教学 Agent 按任务选择 MCP 工具。模型可参与选题，数位比较和判分由确定性规则完成。 | [教学工具验收](reports/agent/README.md) |

## 技术架构

~~~mermaid
flowchart LR
  UI[Vue 3 · TypeScript] -->|HTTP 课件 / WebSocket 答疑| API[FastAPI]
  UI -->|音频与动作| Avatar[Three.js · WebGL]
  API --> Tutor[教学任务编排]
  Tutor --> Tools[MCP 教学工具]
  Tools --> Library[BGE · pgvector · Redis]
  Tutor --> LLM[本地 Qwen]
  API --> Speech[Whisper 识别 / macOS 语音合成]
~~~

### 关键实现

- **打断后怎样避免旧回答继续播放？** [播放桥接层](web/src/avatar/Bridge.ts)在停止、跳播和切换回答时更新播放代次。即使旧音频请求或回调晚到，也不会接管新一轮播放。[回归测试](web/src/avatar/Bridge.test.ts)
- **怎样避免模型判错小数大小？** [教学编排](server/tutor.py)按任务分支，每轮最多调用两个工具。[工具层](server/teaching.py)负责比较、出题、判分、复习统计和教材检索，支持独立 [MCP 客户端接入](api/teaching.md)。
- **设备渲染吃力时怎么办？** [画质控制器](web/src/avatar/quality.ts)在持续低帧率时降低绘图倍率，恢复时采用更长的观察窗口。WebGL 不可用时仍可通过文字和语音上课。

## WebGL 实测

保留原版 GLB 作为默认资源。[构建脚本](web/scripts/optimize-avatar.mjs)用 Meshopt 压缩网格，将 7 张 PNG 纹理转换为 WebP，并在生成实验版时校验骨骼、网格和表情目标。**GLB 文件体积减少 87.1%，固定画质下两版帧率接近。**

| 指标 | 原版 | 实验版 |
| --- | ---: | ---: |
| GLB 文件大小 | 36.82 MB | 4.76 MB |
| 挂载至首个有效绘制提交 | 2,763 ms | 2,724 ms |
| 采样窗口 FPS | 9.97 | 9.94 |
| 帧间隔 P95 | 121.6 ms | 111.6 ms |

渲染数据为各版本 3 次测量的中位数。Chromium 使用 SwiftShader **软件渲染**，固定 DPR 1.00，每次预热 30 秒、采样 60 秒。结果不代表硬件 GPU 表现。

[固定画质测试与逐帧数据](reports/perf/README.md) · [模型压缩与截图对照](reports/webgl/README.md) · [采样代码](web/src/avatar/frames.ts) · [自动化测试](web/tests/fixed.spec.ts)

## 开发与验证

[手动启动与自测](docs/local-setup.md#手动启动与自测) · [前端用例](web/tests/) · [后端用例](server/tests/) · [样机联调](reports/prototype/README.md)

[设计文档](docs/)涵盖[总体架构](docs/02-总体架构.md)、[实时编排](docs/04-后端与实时编排.md)、[协议与数据模型](docs/05-协议与数据模型.md)及 [WebGL 性能预算](docs/07-性能与WebGL优化.md)。文档中的规划和性能目标不等同于已交付功能，实际结果以验收记录为准。

当前版本面向本机演示，未提供多用户登录或公网部署。中文口型采用时长估算，未做声学强制对齐。模型回答可能有误，教学前请核对教材原文。

## 开源依赖与致谢

感谢 [met4citizen/TalkingHead](https://github.com/met4citizen/TalkingHead/tree/v1.8.2)（MIT）提供基于 Three.js 的数字人加载、骨骼动画、表情与口型播放接口。TutorAvatar 通过 npm 集成该库，未修改其渲染器源码。本项目实现了中文口型适配、课堂播放与打断、教学工具编排、教材检索和 WebGL 性能采样。

原始 [MPFB 数字人模型](https://github.com/met4citizen/TalkingHead/blob/v1.8.2/avatars/mpfb.glb)由上游标注为 CC0，实验版由该模型转换而来。本地生成的语音与推理权重不随仓库分发。

[来源与许可](docs/10-来源与许可.md) · [第三方版权与许可声明](web/public/THIRD_PARTY_NOTICES.txt)
