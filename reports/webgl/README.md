# WebGL 模型资源优化与 A/B 实测

**v0.6 · 课堂入口：** [优化版课堂](http://127.0.0.1:5177/?mode=demo&avatar=optimized)（本机服务启动后可打开）。默认不带 `avatar=optimized`，继续使用原始模型。

本次保留 TalkingHead v1.8.2 的原始 `mpfb.glb`，增加单独的 `mpfb-optimized.glb` 作为可切换实验资源。优化面向网络传输和纹理解码体积；对帧率的影响通过同一浏览器里的 A/B 运行测量，没有预设性能一定提升。

## 资源变换

构建脚本先读取本地原模型并校验其 Git blob SHA-1 `cd2ebbe1fe8bcbf3d5b2dfbf1262a7f76814e68f`，再将网格用 Meshopt 高级别压缩（POSITION 16 bit、NORMAL 12 bit、UV 14 bit），把纹理转换为质量 88 的 WebP，effort 5，长边最多 2048 像素，保留 alpha。写出后重新解析 GLB，并逐项比较 mesh 名、node 名、skin joint 名、primitive morph target 数量和 target 名，以及纹理数量；任何不一致都会让构建失败。

| 资源                      |   GLB 字节 | 纹理      | 完整性                                                                |
| ------------------------- | ---------: | --------- | --------------------------------------------------------------------- |
| 原始 `mpfb.glb`           | 36,815,920 | 7 张 PNG  | 上游输入                                                              |
| 实验 `mpfb-optimized.glb` |  4,760,728 | 7 张 WebP | 8 mesh、76 nodes、67 joints、6 个 mesh 含 morph targets，名称逐项匹配 |

GLB 体积下降 **87.1%**。变换使用有损属性量化和 WebP，因此像素及几何数值可能存在细微偏差；节点、绑定骨骼和表情目标结构保持一致。`assets.json` 保留源文件及每张纹理的字节数和 MIME。

## A/B 方法与结果

命令：在 `web` 目录运行 `TUTOR_WEBGL_SHOTS=1 npx playwright test webgl-benchmark.spec.ts`。测试对两个资源分别重新载入课堂，在相同 Chromium context 和 1360×900 CSS 像素 viewport 下播放同一段本地课件，等首帧后进行 10 秒采样。原版先跑、优化版后跑；每种只有一次运行。Playwright Chromium 143.0.7499.4，Node v20.20.2，macOS，WebGL2 强制 SwiftShader 软件渲染。浏览器质量控制将两次 DPR 都降到 0.70。原始 JSON 在 `ab.json`。

| 指标                   |         原版 |      优化版 | 说明                                              |
| ---------------------- | -----------: | ----------: | ------------------------------------------------- |
| GLB 响应 body          | 36,815,920 B | 4,760,728 B | Content-Length / encoded body                     |
| 资源请求耗时           |     1,542 ms |    1,372 ms | PerformanceResourceTiming duration；单次          |
| 首帧                   |     2,377 ms |    1,959 ms | 从页面导航开始到渲染状态就绪                      |
| 应用采样 FPS           |           11 |           9 | 整数展示，SwiftShader 环境                        |
| 帧间隔 P95             |     115.9 ms |    179.3 ms | 桥接采集最近帧间隔的 P95                          |
| 主线程 render 提交 P95 |       0.4 ms |      0.5 ms | `renderer.render()` 调用耗时，不代表 GPU 完成时间 |
| 样本帧数 / 10 秒       |          166 |         142 | 60 秒滚动窗口内的有效样本                         |
| DPR                    |        0.70× |       0.70× | 浏览器质量控制当前值                              |
| 三角形 / draw calls    |   83,686 / 8 |  83,686 / 8 | 几何结构不变                                      |
| 解码纹理估算           |    181.3 MiB |   117.3 MiB | RGBA 像素加完整 mip 链估算，约下降 35.3%          |

优化版在这次软件渲染采样中采样 FPS 更低，帧间 P95 更高。可确认的是模型下载字节显著降低、首帧单次读数更短、纹理内存估算更低；这些单次读数不足以证明首帧或稳定帧性能因变换而提升。硬件 GPU、缓存状态、后台负载、驱动、浏览器和降 DPR 都会影响结果。正式比较需在目标设备清缓存、多轮交叉顺序采样并报告分布。

`renderer.info` 的 texture object 数包含 Three.js 或 TalkingHead 内部对象，不是 GLB 纹理图片计数。应用统计里的内存是按解码 RGBA 和完整 mip 链估算，不是显卡实际 VRAM；提交 P95 也不测 GPU 执行时间。

## 预览

| 原版，同一课堂                               | 优化版，同一课堂                                |
| -------------------------------------------- | ----------------------------------------------- |
| ![原版 1360px WebGL 课堂](original-1360.png) | ![优化版 1360px WebGL 课堂](optimized-1360.png) |

另有窄屏优化版截图：[390px](optimized-390.png)。

## 复现与文件

```bash
cd web
npm run model:optimize
TUTOR_WEBGL_SHOTS=1 npx playwright test webgl-benchmark.spec.ts
```

生成器需安装 `web` 中 npm 依赖。它会覆写优化版 GLB 和 `assets.json`，但不会改写源 GLB。基准会写 `ab.json` 和两张 1360px 截图。构建工具 glTF Transform 4.5.1、meshoptimizer 1.3.0 使用 MIT；sharp 0.34.5 使用 Apache-2.0，均为构建依赖。上游 MPFB 模型在 TalkingHead v1.8.2 资源 README 中标注 CC0；项目声明见 [`THIRD_PARTY_NOTICES.txt`](../../web/public/THIRD_PARTY_NOTICES.txt)。
