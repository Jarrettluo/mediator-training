"""自动分配发言 —— 「下一句该谁说」的路由判定

设计取舍（2026-12-26 实测）：
- 不做多角色合并会话：Qwen-Audio Realtime 的 voice 只能在第一次 session.update 设置，
  中途改音色会被拒（实测 `Cannot update 'voice' after session has started processing audio`）。
  所以音色靠「一个角色一条 WS」保证，路由只负责「轮转到谁」。
- 路由用文本 LLM 而非语音模型：只需 1 个 token 的输出，实测 flash 级模型 ~0.45s。
  输出用数字（0/1/2）而不是 JSON —— 少吐 10 几个 token，省下来的就是体感延迟。
- LLM 不可用/超时/输出不合法 → 退到规则兜底（点名匹配 / 轮转），永不阻塞对话。
"""
import asyncio
import logging
import re
import time
from dataclasses import dataclass
from typing import Optional

import httpx

from backend.config import settings

logger = logging.getLogger(__name__)

# 拼进 prompt 的最近对话条数。太多会拖慢首 token，且早期内容对路由没用。
HISTORY_LIMIT = 10

_LABELS = {"mediator": "调解员"}

# 共用连接池：路由每句都要判一次，每次新建 TLS 握手要多花 150~250ms。
_client: Optional[httpx.AsyncClient] = None


def _get_client() -> httpx.AsyncClient:
    global _client
    if _client is None or _client.is_closed:
        _client = httpx.AsyncClient(
            timeout=httpx.Timeout(settings.router_timeout, connect=1.5),
            limits=httpx.Limits(max_keepalive_connections=4, keepalive_expiry=120),
        )
    return _client


async def close_client() -> None:
    """应用关闭时释放连接池。"""
    global _client
    if _client is not None:
        try:
            await _client.aclose()
        finally:
            _client = None


@dataclass
class RouteDecision:
    """一次路由判定的结果。"""

    next_npc: Optional[str]
    source: str = "llm"      # llm | heuristic | none
    latency_ms: int = 0
    raw: str = ""


def _label_for(npc_id: str, case) -> str:
    npc = case.npcs.get(npc_id)
    if not npc:
        return npc_id
    return npc.role_label or npc.name or npc_id


def build_prompt(case, history: list[tuple[str, str]], utterance: str,
                 last_speaker: Optional[str]) -> tuple[str, str, dict[str, str]]:
    """返回 (system, user, digit→npc_id)。

    history: [(role, text)]，role 是 "mediator" 或 npc_id，按时间正序。
    """
    npc_ids = list(case.npcs.keys())
    digit_map = {str(i + 1): npc_id for i, npc_id in enumerate(npc_ids)}
    npc_lines = "\n".join(
        f"{i + 1} = {_label_for(npc_id, case)}（{case.npcs[npc_id].display_name or npc_id}）"
        for i, npc_id in enumerate(npc_ids)
    )
    system = f"""你是调解训练的主持调度器。看对话记录，判断调解员说完最后这句话之后，下一个该谁开口。

参与方：
{npc_lines}

规则：
- 调解员点名、直接向某一方发问、或明显在等某一方回应 → 选该方。
- 调解员顺着某方刚才的话继续说（评价、反驳、施压、释明法律 / 引法条 / 举判例 / 说后果），即使没点名 → 选那一方（通常是「上一轮说话人」）。
- 泛问双方（如「双方各自说说」）→ 选上一轮还没说话的那一方。
- 上一轮刚说过的人，只有当调解员点名、追问、或针对他刚才的话时，才让他继续说。
- 只有以下情况选 0：调解员在安抚双方情绪（「别急」「慢慢来」）、附和（「嗯」「好的」「我了解了」）、泛泛总结复述、宣布流程或结束、或明确让双方先想想。
- 特别重要：如果「调解员刚说」是一句没有完整意思的碎片 —— 语气词（「呃」「嗯」「啊」）、单个字（「没」「对」）、
  或听不出含义的误识别（如「快也对关」）—— 一律选 0，不要让 NPC 接话（NPC 只会把上一句再重复一遍）。
  只有能看出调解员在向某一方提问、释法、评价、施压时，才选人。
- 拿不准就选 0。

只输出一个数字：0、{"/".join(digit_map)} 之一。不要标点，不要解释。"""

    lines = []
    for role, text in history[-HISTORY_LIMIT:]:
        name = _LABELS.get(role) or _label_for(role, case)
        lines.append(f"{name}：{text}")
    if last_speaker and last_speaker in case.npcs:
        lines.append(f"（上一轮说话人：{_label_for(last_speaker, case)}）")
    lines.append(f"调解员刚说：{utterance}")
    return system, "\n".join(lines), digit_map


def heuristic_decide(case, utterance: str, last_speaker: Optional[str]) -> Optional[str]:
    """LLM 不可用时的兜底：先看有没有点名，再按轮转。"""
    text = utterance or ""
    hit: list[str] = []
    for npc_id, npc in case.npcs.items():
        names = {n for n in (npc.role_label, npc.name, npc.display_name) if n}
        if any(n and n in text for n in names):
            hit.append(npc_id)
    if len(hit) == 1:
        return hit[0]
    # 「你们两位」「双方」这种同时提到两人的，算泛问 → 轮转
    others = [npc_id for npc_id in case.npcs if npc_id != last_speaker]
    looks_like_question = bool(re.search(r"[?？]|吗|呢|是不是|怎么|为什么|多少", text))
    if looks_like_question and others:
        return others[0]
    return None


async def decide(
    case,
    history: list[tuple[str, str]],
    utterance: str,
    last_speaker: Optional[str],
    *,
    model: Optional[str] = None,
    timeout: Optional[float] = None,
) -> RouteDecision:
    """判定下一句由谁说。永不抛异常（失败退规则兜底）。"""
    t0 = time.monotonic()
    if not settings.llm_base_url or not settings.llm_api_key:
        return RouteDecision(
            next_npc=heuristic_decide(case, utterance, last_speaker),
            source="heuristic",
            latency_ms=int((time.monotonic() - t0) * 1000),
        )

    system, user, digit_map = build_prompt(case, history, utterance, last_speaker)
    use_model = model or settings.router_model or settings.llm_model
    timeout_s = timeout or settings.router_timeout
    url = settings.llm_base_url.rstrip("/") + "/v1/messages"
    payload = {
        "model": use_model,
        "max_tokens": 2,
        "thinking": {"type": "disabled"},
        "system": system,
        "messages": [{"role": "user", "content": user}],
    }
    headers = {
        "x-api-key": settings.llm_api_key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
    }
    try:
        client = _get_client()
        resp = await client.post(url, json=payload, headers=headers)
        resp.raise_for_status()
        data = resp.json()
        text = "".join(
            block.get("text", "")
            for block in data.get("content", [])
            if block.get("type") == "text"
        )
        m = re.search(r"[012]", text)
        if not m:
            raise ValueError(f"路由输出无法解析: {text!r}")
        digit = m.group(0)
        return RouteDecision(
            next_npc=digit_map.get(digit),
            source="llm",
            latency_ms=int((time.monotonic() - t0) * 1000),
            raw=text.strip()[:20],
        )
    except Exception as exc:
        logger.warning(f"route llm failed ({type(exc).__name__}: {exc}); fallback heuristic")
        return RouteDecision(
            next_npc=heuristic_decide(case, utterance, last_speaker),
            source="heuristic",
            latency_ms=int((time.monotonic() - t0) * 1000),
        )
