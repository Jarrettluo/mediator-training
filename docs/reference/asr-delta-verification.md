# 调解员转写 delta 事件验证

**问题：** 服务端是否会下发 `conversation.item.input_audio_transcription.delta`？
需求 4.3「ASR 回显边说边出字」依赖它。

**状态：** ✅ 已由官方协议文档确认会下发；真机抽验仍建议做一次（步骤见下）。

**结论（文档依据，非真机观测）：** 会下发。

`docs/reference/aliyun-realtime/websocket-protocol.md:86` 在标准交互时序的第 4 步写明：

> 服务端检测到语音开始，返回 `input_audio_buffer.speech_started`，同时流式返回 ASR
> 转写增量 `conversation.item.input_audio_transcription.delta`。

同文档第 90 步描述 NPC 侧对应的是 `response.audio_transcript.delta` —— 两个方向都有
增量事件，与 `aliyun_client.py:213` 的 handler 一致。

## 代码路径（已核对，三处命名一致）

| 环节 | 位置 | 说明 |
|---|---|---|
| 上游事件 | `backend/aliyun_client.py:213` | `conversation.item.input_audio_transcription.delta` 与 `response.audio_transcript.delta` 一起处理 |
| 角色判定 | `backend/aliyun_client.py:217` | 事件名含 `response` → `assistant`，否则 `user` |
| 下发前端 | `backend/main.py:262` | `role_label = npc_id if role == "assistant" else "mediator"` |
| 前端消费 | `frontend/js/pages/training.js:212` | `role === "mediator"` → 追加到底部 ASR 回显；否则 `appendDelta()` 逐字渲染气泡 |

注：`transcript_delta` 不下发 `npc` 字段，前端用 `msg.npc || msg.role` 兜底 —— NPC 侧
的 `role` 本身就是 `npc_id`（`main.py:262`），所以取值正确。

## 真机抽验步骤（可选）

在服务器上跑，用真麦克风说一句完整的话（例如「王女士您好，我是本次调解的调解员」），
然后看**后端**日志（`--log-level debug` 下 `Aliyun event: type=...` 每行一个事件）：

```bash
grep -o "Aliyun event: type=[a-z_.]*" <后端日志> | sort | uniq -c | sort -rn
grep -c "input_audio_transcription.delta" <后端日志>
```

同时确认前端行为：

- [ ] 说话过程中底部 ASR 回显**逐字**增长；
- [ ] 停顿判停后，整段文本落成右侧调解员气泡，回显区清空。

## 对真机验收的影响

- **delta 正常下发** → 「ASR 回显边说边出字」可以作为验收项。
- **delta 未下发**（与本文件结论不符时）→ 该行为**不作为验收项**：回显退化为整段一次性
  出现，功能不缺失。**不需要改任何代码**（前端两条路径都在，见 `training.js:199-224`）。
