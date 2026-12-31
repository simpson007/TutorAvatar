# 知屿课堂 · TutorAvatar

> AI 数字人助教运行时<br>
> 上游项目：[met4citizen/TalkingHead](https://github.com/met4citizen/TalkingHead)<br>
> 本地原型：v0.7 · 固定画质 WebGL 对照。下方 11 章为目标设计，实际功能以运行说明与验收报告为准。

学生可以在讲解中打断数字人，追问小数比较的步骤、查看教材出处，再做一道同类练习。macOS 课件模式无需 API Key；本地推理、语音识别和教材库按需安装。

![知屿课堂：小数比较与随堂练习](reports/agent/classroom.png)

[固定画质对照与逐帧数据](reports/perf/README.md) · [来源与许可](docs/10-来源与许可.md)

[教学工具验收](reports/agent/README.md) · [练习课堂](reports/agent/classroom.png) · [学习记录](reports/agent/review.png) · [MCP 接入](api/teaching.md)

[语音与渲染验收](reports/voice/README.md) · [语音课堂截图](reports/voice/classroom.png)

[WebGL 模型优化与 A/B 报告](reports/webgl/README.md) · [优化模型课堂](http://127.0.0.1:5177/?mode=demo&avatar=optimized) · [优化课堂截图](reports/webgl/optimized-1360.png)

[教材与练习验收](reports/knowledge/README.md) · [教材问答截图](reports/knowledge/book.png) · [实时答疑记录](reports/realtime/README.md) · [数位板书](reports/realtime/comparison.png) · [窄屏预览](reports/realtime/comparison-mobile.png) · [样机联调记录](reports/prototype/README.md)

## 本地运行（macOS）

安装 Node.js 22.13+（推荐 24）、npm、uv 和 macOS 普通话语音 Tingting。在 Finder 双击 [启动知屿课堂.command](启动知屿课堂.command)，或在该目录运行：

```bash
./启动知屿课堂.command
```

首次启动需联网安装依赖。脚本用 macOS `say` 在本机准备 8 段固定音频，启动 FastAPI 和 Vite，打开 [互动课堂](http://127.0.0.1:5177/)。在启动终端按 Ctrl+C 停止。脚本不会覆盖已经运行的课堂服务。

### 课件问答与本地 AI

- [课件模式](http://127.0.0.1:5177/?mode=demo)：无需模型。播放课件，打断后问“为什么可以在末尾补零？”，选择“出一道题考考我”并查看答案。示例问答走 HTTP，语音来自预先生成的 PCM。
- [本地 AI](http://127.0.0.1:5177/?mode=ai)：安装模型后可用，无需 API Key。先问“0.08 和 0.8 谁更大？”，观察板书；再问“生活中哪里会用到小数？”，追问“刚才的例子还能怎么理解？”。生成和朗读时均可直接问下一题。引擎标签区分数位计算、课件讲解和本地 Qwen。模型可能讲错，教学前请核对。

**可选模型安装**：在项目根目录执行 ./scripts/install-model.sh。已有权重时只校验文件并检查依赖；首次下载约 1.12 GB，下载后重启课堂。使用 [Qwen2.5-1.5B-Instruct-GGUF](https://modelscope.cn/models/Qwen/Qwen2.5-1.5B-Instruct-GGUF) 的 Q4_K_M 权重及 node-llama-cpp 3.22.5 预编译包，本机为 Apple Silicon。权重放在 .runtime/tutor.gguf，不随前端发布；使用或分发请核对模型仓库的授权条款。首次模型提问会加载权重。

**实现边界**：Vue 3、TypeScript、TalkingHead 1.8.2、Three.js 0.186.0、FastAPI。WebSocket 传递文字增量与 PCM 二进制帧，macOS say 按句合成，浏览器收齐一句再播。根据拼音声韵母和有声区间估算口型，缺少中文时回退到音量包络，未做声学强制对齐。无 WebGL 时保留文字和语音。进度和最近 60 条消息保存在当前浏览器，答疑携带最近三轮完整上下文。不要输入隐私信息。启用教材库后，最近 30 轮已完成的 AI 答疑也会写入本机 PostgreSQL。仅供本机单用户，不含登录或公网部署。

### WebGL 模型资源优化（v0.6）

原始 MPFB GLB 保留不变，新增可选实验资源 `web/public/models/mpfb-optimized.glb`。该资源将 7 张 PNG 转为保留 alpha 的 WebP，最大边 2048，并对网格属性做量化和 Meshopt 压缩；加载后校验 76 个节点、67 个关节、8 个网格和 6 个带 morph target 的网格。优化文件为 4,760,728 bytes，原文件为 36,815,920 bytes，传输体积减少 87.1%。

默认课堂继续使用原模型。打开[优化版课堂](http://127.0.0.1:5177/?mode=demo&avatar=optimized)进行实验，完整方法、原版/优化版对照数据和截图见 [WebGL 报告](reports/webgl/README.md)。当前对照在 Playwright Chromium 的 SwiftShader 软件渲染环境采集，每个版本单次运行；数据只描述该测试环境，不代表独立 GPU 设备表现。首帧、帧间 P95、DPR 和纹理估算都有记录，纹理估算不是设备实测显存。

在 `web` 目录执行 `npm run model:optimize` 可按脚本重建实验资源和 `reports/webgl/assets.json`。脚本先校验 TalkingHead v1.8.2 上游模型 Git blob，再检查骨骼、表情和纹理完整性。

### 专项练习与错题复习（v0.5）

在[本地 AI 课堂](http://127.0.0.1:5177/?mode=ai)输入“我想练十分位相同，需要看百分位的题”。先选一次“等于”，点「学习记录」查看答题情况，再点「错题再练」换一道同类题。选择正确答案后观察板书高亮，展开「教学步骤」查看工具状态与单次调用时间。也可以试试“我想练在最后多写一个零大小不变的题”。

- 教学流程按任务类型分支，每轮最多调用两个 MCP 工具。明确的数位要求由规则匹配，部分自然语言专项请求由本机 Qwen 选择题型，模型不负责判分。普通自由问答没有强行插入工具步骤。
- 浏览器在完成判题后保留最近 30 次有效作答，按知识点统计，重试单独计次；提示和看答案不计次。开启数据库时，已保存答疑可包含当时的练习快照。清空对话同时删除练习记录；重置章节进度不删除练习记录。
- 独立 MCP 联调：从项目根目录运行 `server/.venv/bin/python scripts/check_mcp.py`。仅使用本地标准输入输出，不向公网开放端口。详见[教学工具协议](api/teaching.md)。

### 语音对话（v0.4）

打开[语音课堂](http://127.0.0.1:5177/?mode=ai)，播放第一节，点「语音对话」并允许麦克风。等到「正在听」后说“为什么小数末尾可以补零？”。检测到持续人声时先停播，短暂停顿后自动提交最终转写。识别预览不发送给问答模型。建议戴耳机，扬声器回声可能触发打断。

- 仅主动开麦时采集。单段最多 15 秒，识别期间不接收下一句。点击「关闭麦克风」、切到后台或空闲 90 秒会释放音轨。音频只送本机服务，不写录音文件；已提交的转写按文字问答保存。关闭麦克风不会删除已发送的问题。
- 语音为独立可选依赖。Apple Silicon 实测使用 Python 3.12、mlx-whisper 0.4.3、MLX 0.32.1 与 [Whisper large-v3-turbo](https://huggingface.co/mlx-community/whisper-large-v3-turbo)。服务先查找已有解释器和本地 Hugging Face 快照，依次选择 turbo、small、base。缺少本地模型时仍可打字，服务不会在提问时下载模型。
- 新机器可在项目根目录按需运行下列命令。首次安装依赖和下载模型需要联网及数 GB 可用空间。已有完整模型时跳过下载，将 `TUTOR_WHISPER` 指向含 config.json 和 weights.safetensors 或 weights.npz 的目录。更换环境变量前先停止旧后端。

~~~bash
uv venv --python 3.12 .runtime/asr
uv pip install --python .runtime/asr/bin/python 'mlx-whisper==0.4.3' 'mlx==0.32.1'
.runtime/asr/bin/python -c 'from huggingface_hub import snapshot_download; snapshot_download("mlx-community/whisper-large-v3-turbo", allow_patterns=["config.json", "weights.safetensors"])'
export TUTOR_ASR_PYTHON="$PWD/.runtime/asr/bin/python"
./启动知屿课堂.command
~~~

检查[服务状态](http://127.0.0.1:5177/health/ready)的 `voice` 字段，它表示已找到解释器和模型文件；首句才会加载模型。首次启动较慢。浏览器拒绝权限时可继续打字。

### 教材库与随堂练习（v0.3）

本机已配置时，先打开 Docker Desktop，再启动课堂，进入 [教材问答](http://127.0.0.1:5177/?mode=book)。新环境需要在项目目录先运行以下命令：

~~~bash
./scripts/install-model.sh
./scripts/knowledge.sh
./启动知屿课堂.command
~~~

- 安装脚本使用 Docker Compose 启动 PostgreSQL 17 / pgvector 与 Redis，下载并校验 [BGE 中文小模型 ONNX 量化版](https://huggingface.co/Xenova/bge-small-zh-v1.5)。本机连接信息在 .runtime/library.env，勿提交、分享或随意删除。已有课堂需要重启后端。若数据库启动失败，可继续使用基础课堂。
- 点击「教材库」，导入 [科学活动课.md](examples/科学活动课.md)，点「使用教材提问」，问“星沙瓶实验需要量取多少毫升蓝色溶液？”。可展开出处核对标题、段落和原文。上传限 5 MB、PDF 最多 50 页，总计不超过 160 个片段。只导入可信、具有使用权的资料，扫描件请先做 OCR。
- 点「出一道题考考我」，选择答案、要提示或查看解析。练习现有十二组小数题，数位比较直接计算，不依赖语言模型评分。关掉「依据教材回答」回到自由对话。
- 课堂终端退出后容器仍可运行。在项目根目录用 docker compose --env-file .runtime/library.env stop 停止服务，保留数据卷。清空对话删除当前会话；只删除资料不影响历史引用快照。若清除了整个浏览器站点存储，原会话 ID 也会丢失。

### 手动启动与自测

在项目根目录分别打开两个终端。没有默认语音时，以 `say -v '?'` 查看可用语音，设置 `TUTOR_VOICE` 后重新运行 prepare.py。

```bash
# 终端 1
cd server
uv sync --frozen
uv run --frozen python prepare.py
uv run --frozen pytest -q
uv run --frozen uvicorn app:app --host 127.0.0.1 --port 8767
```

```bash
# 终端 2
cd web
npm ci
npm test
npm run build
npm run dev
```

两端就绪后，在 web 下运行 `npx playwright install chromium` 和 `npm run e2e`。未安装模型时会跳过本地推理浏览器用例。检查 [API 就绪状态](http://127.0.0.1:8767/health/ready)，返回 clips=8 代表本地样本已生成。生产构建仍需要独立 API，验证构建产物可用 `npx vite preview`。

**来源及许可**：使用 npm 上游接口，不修改渲染器源码。模型来自 [v1.8.2 的 mpfb.glb](https://github.com/met4citizen/TalkingHead/blob/v1.8.2/avatars/mpfb.glb)，上游标注 CC0；详见[声明](web/public/THIRD_PARTY_NOTICES.txt)。本地生成的语音在 server/media，已排除出版本控制和前端包，公开演示或分发前另核对音色与录制授权。

## 1. 项目目标

TutorAvatar 是一个面向教育场景的浏览器端 AI 数字人助教：课程知识库负责提供可信内容，Agent 负责组织教学步骤，TTS 与口型数据驱动数字人表达，Three.js/WebGL 完成实时渲染，学生可以在讲解过程中随时打断和追问。

项目定位不是“3D 聊天机器人”，而是可配置、可观测、可恢复的 **AI 助教运行时**。

## 2. 文档目录

| 文件 | 内容 | 状态 |
|---|---|---|
| [00-项目定位与范围.md](docs/00-项目定位与范围.md) | 项目定位、用户场景、MVP 边界、成功标准 | 已完成 |
| [01-需求与验收.md](docs/01-需求与验收.md) | 功能需求、非功能需求、验收口径 | 已完成 |
| [02-总体架构.md](docs/02-总体架构.md) | 系统架构、模块边界、核心时序 | 已完成 |
| [03-前端与TalkingHead集成.md](docs/03-前端与TalkingHead集成.md) | Vue/TypeScript、渲染桥接、资源与状态管理 | 已完成 |
| [04-后端与实时编排.md](docs/04-后端与实时编排.md) | FastAPI、LLM/TTS 流式管线、打断与恢复 | 已完成 |
| [05-协议与数据模型.md](docs/05-协议与数据模型.md) | REST、WebSocket、二进制帧、数据库表 | 已完成 |
| [06-动作编排与安全.md](docs/06-动作编排与安全.md) | 结构化动作 DSL、白名单、鉴权与多租户 | 已完成 |
| [07-性能与WebGL优化.md](docs/07-性能与WebGL优化.md) | 性能预算、质量分级、显存与上下文管理 | 已完成 |
| [08-测试与发布.md](docs/08-测试与发布.md) | 单元、契约、E2E、弱网、稳定性与部署 | 已完成 |
| [09-开发计划与排期.md](docs/09-开发计划与排期.md) | 四周迭代计划、任务拆分、每日验收 | 已完成 |
| [10-来源与许可.md](docs/10-来源与许可.md) | 上游集成边界、模型来源与分发说明 | 已完成 |

辅助目录：

```text
TutorAvatar/
├── README.md
├── docs/
├── adr/          # 架构决策记录
├── api/          # OpenAPI / WebSocket 协议草稿
├── diagrams/     # Mermaid / 架构图源文件
└── scripts/      # 压测、协议校验、演示数据脚本
```

## 3. 编写原则

1. 先定义边界，再写技术方案；每章都要能落到任务和验收。
2. P0 先形成完整闭环：提问 → 知识检索 → 流式回答 → 中文口型 → 打断恢复。
3. 数字人动作必须来自受限协议，不允许模型直接输出任意骨骼、脚本或资源 URL。
4. 所有性能数字必须来自实测，注明测量条件与限制。
5. 按实际贡献区分接口集成与上游源码修改，保留 MIT 许可、版权声明、上游链接和差异说明。
6. 演示数据使用公开或合成课程资料，不使用公司学生数据、内部配置或真实密钥。

## 4. 开发阶段计划交付物

- 可本地启动的 `web + server` 最小闭环；
- 一个可公开访问的演示环境或三分钟演示视频；
- 协议、数据模型、架构图和与上游的差异说明；
- 自动化测试、弱网/打断/长会话测试报告；
- 一份包含原始数据和复现命令的渲染性能对照报告。
