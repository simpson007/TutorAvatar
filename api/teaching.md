# v0.5｜教学工具与课堂事件

[使用说明](../README.md) · [工具实现](../server/teaching.py) · [编排](../server/tutor.py) · [客户端校验](../web/src/teaching.ts)

## 两种调用方式

课堂 API 进程使用 Python MCP SDK 的内存传输，每个需要工具的回合建立独立会话，同一回合可依次执行两个工具。调用方根据题型、当前题号和作答记录选择分支；没有让模型生成任意工具名或直接执行模型输出。前端仍用原课堂 WebSocket，音频帧格式不变。

本机 MCP 客户端也可以独立启动相同工具集。先在项目根目录运行以下命令：

~~~bash
(cd server && uv sync --frozen)
server/.venv/bin/python scripts/check_mcp.py
~~~

第二条命令使用 SDK 启动子进程、协商协议、列出工具并逐项调用，不依赖 Vite 和课堂 API。若使用其他支持 stdio 的客户端，将 command 设为本项目 server/.venv/bin/python 的绝对路径，args 仅传入 server/teaching.py 的绝对路径。例如在项目根目录运行下面的命令，打印当前机器的配置示例（不会写入客户端设置）：

~~~bash
server/.venv/bin/python - <<'PY'
import json, pathlib, sys
entry = pathlib.Path('server/teaching.py').resolve()
print(json.dumps({'mcpServers': {'tutoravatar': {'command': sys.executable, 'args': [str(entry)]}}}, indent=2))
PY
~~~

独立进程会尝试初始化本机教材库。未配置或离线时，检索返回 unavailable，其他四个工具仍可用。仅连接可信的本机客户端：检索结果包含导入的原文，接入其他模型前请核对资料使用范围。工具未开放文件导入、删除或按会话读取历史的能力。

## 输入与输出

| 名称 | 参数示例 | 返回与限制 |
| --- | --- | --- |
| compare_decimals | {"left":"0.08","right":"0.8"} | board 与 exact。数字用字符串传输，整数、小数部分各最多六位，不支持负数。 |
| new_exercise | {"skill":"高位相同再往右","place":"百分位","exclude":5} | quiz、left、right、exact，不回传答案。三个参数均可省略，place 可选百分位或千分位。 |
| grade_answer | {"quiz":2,"answer":"="} | 支持 <、=、>、hint、solution。提示或答错保留 quiz，答对或看答案返回 board。 |
| review_progress | {"attempts":[{"quiz":2,"answer":"<"}]} | 传入从旧到新的选择，返回每项统计 rows、总体 total 与 correct、复习目标 target。 |
| search_materials | {"query":"为什么小数末尾可以补零？"} | hit 时返回一段 citation；missing 与 unavailable 分别表示未命中和服务不可用。 |

题号是 0–11 的整数。作答记录最多 30 条，仅包含题号和比较符号，正误由服务端用 Decimal 重算。题库按十分位比较、高位相同再往右、末尾补零分组。复习目标先按错误次数降序，平局选最近出错的知识点；没有错误时返回空目标。练习快照来自本机浏览器，用于学习反馈，不是考试成绩凭证。

## 课堂消息增量

- user.question.payload 增加可选 attempts，缺省为空数组。仍支持此前的 quiz、scope、history、persist。
- turn.accepted.payload 增加 task（未解题面）、review（含 attempts 的快照）、trace（本轮计时）。原 board 只用于已知结论。发题显示问号；提示或答错补齐数位；答对或查看答案再展示比较符号和差异列。
- trace 中每项为 name、status、ms。分类步骤为 rule_skill 或 qwen_skill，工具步骤名称与上表一致。耗时从分类或调用开始计时，不含整个页面、语音播放、MCP 握手等开销。未命中、离线、分类降级和工具失败分别显示不同状态。
- 只在 turn.completed 后更新浏览器练习统计。中断、断连及尚未完成的结果不作为新成绩写入浏览器。数据库沿用每个会话最近 30 轮的留存策略，历史恢复只能取回留存范围内的快照。
