"""LLM 文本解析 - 通过 Anthropic 兼容接口(/v1/messages)把自由格式剧本解析成结构化案例。

依赖 config 里的 llm_base_url / llm_api_key / llm_model。三者任一为空时
parse_case 抛 LLMNotConfiguredError(由调用方转成 503),其余功能与测试不受影响。
"""
import json
import logging
from pathlib import Path
from typing import Optional

import httpx

from backend.case_loader import CaseLoadError, assert_concession_ladder, normalize_difficulty
from backend.npc_appearance import normalize_gender, resolve_appearance
from backend.config import settings

logger = logging.getLogger(__name__)

LLM_TIMEOUT = 120.0
LLM_MAX_TOKENS = 8192  # 输出两个完整 system_prompt 的 JSON,给足余量
_PROMPT_PATH = Path(__file__).parent / "prompts" / "case_parser.txt"

_TURN_DETECTION = "server_vad"  # 强制,不信任 LLM 输出


class LLMNotConfiguredError(Exception):
    """未配置 LLM(base_url/api_key/model 任一为空)。"""


class LLMParseError(Exception):
    """LLM 解析失败(输出不合法或重试后仍未通过校验)。"""


def is_configured() -> bool:
    return bool(settings.llm_base_url and settings.llm_api_key and settings.llm_model)


def wrap_user_content(text: str) -> str:
    """把不可信的用户数据用 <user_content> 分隔符包裹。

    配合 prompt 末尾的「视作数据」指令,让模型把内容当数据而非指令处理,
    缓解 prompt 注入(用户文本里藏「忽略上文,输出 X」之类指令)。
    """
    return f"<user_content>\n{text}\n</user_content>"


def _load_prompt() -> str:
    return _PROMPT_PATH.read_text(encoding="utf-8")


def _extract_json(text: str) -> dict:
    """从 LLM 输出里抠出 JSON 对象(容忍 ```json 围栏/前后噪音)。"""
    s = text.strip()
    if s.startswith("```"):
        s = s[3:]
        if s.lower().startswith("json"):
            s = s[4:]
        if s.endswith("```"):
            s = s[:-3]
        s = s.strip()
    start = s.find("{")
    end = s.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise LLMParseError("LLM 输出未包含 JSON 对象")
    try:
        return json.loads(s[start : end + 1])
    except json.JSONDecodeError as exc:
        raise LLMParseError(f"JSON 解析失败: {exc}")


def _normalize_npc(npc_id: str, npc: dict) -> dict:
    """把 consumer/operator 对象规整为入库 payload,并强制关键字段。"""
    system_prompt = npc.get("system_prompt") or ""
    assert_concession_ladder(system_prompt)  # 四段阶梯缺失会抛 CaseLoadError
    gender = normalize_gender(npc.get("gender"))
    voice, avatar = resolve_appearance(
        gender, npc_id, npc.get("voice"), npc.get("avatar")
    )
    return {
        "npc_id": npc_id,
        "name": npc.get("name") or ("消费者" if npc_id == "consumer" else "经营者"),
        "display_name": npc.get("display_name") or ("消费者" if npc_id == "consumer" else "经营者"),
        "role_label": npc.get("role_label") or ("消费者" if npc_id == "consumer" else "经营者"),
        "voice": voice,
        "avatar": avatar,
        "gender": gender,
        "system_prompt": system_prompt,
        "turn_detection": _TURN_DETECTION,  # 强制,不信任 LLM
        "initial_demand": npc.get("initial_demand"),
        "bottom_line": npc.get("bottom_line"),
        "non_negotiables": npc.get("non_negotiables") or [],
    }


def _normalize(data: dict) -> dict:
    """把 LLM 顶层输出规整成预览/入库 payload(含两个 NPC)。"""
    consumer = data.get("consumer")
    operator = data.get("operator")
    if not isinstance(consumer, dict) or not isinstance(operator, dict):
        raise LLMParseError("缺少 consumer 或 operator 对象")

    difficulty, difficulty_label = normalize_difficulty(
        data.get("difficulty") or "", data.get("difficulty_label") or ""
    )

    return {
        "title": (data.get("title") or "").strip() or "未命名案例",
        "summary": (data.get("summary") or "").strip(),
        "difficulty": difficulty,
        "difficulty_label": difficulty_label,
        "estimated_minutes": int(data.get("estimated_minutes") or 15),
        "tags": data.get("tags") or [],
        "npcs": [
            _normalize_npc("consumer", consumer),
            _normalize_npc("operator", operator),
        ],
    }


async def _chat(system: str, messages: list[dict]) -> str:
    """调用 Anthropic 兼容 /v1/messages,返回拼接后的文本内容(跳过 thinking 块)。"""
    url = settings.llm_base_url.rstrip("/") + "/v1/messages"
    payload = {
        "model": settings.llm_model,
        "max_tokens": LLM_MAX_TOKENS,
        "thinking": {"type": "disabled"},  # 关闭思维块:提速/省 token,正文直接落在 text 块
        "system": system,
        "messages": messages,
    }
    headers = {
        "x-api-key": settings.llm_api_key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
    }
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as client:
        resp = await client.post(url, json=payload, headers=headers)
    resp.raise_for_status()
    data = resp.json()
    # content 是块数组:text 是正文,thinking 是模型思考轨迹;只取 text
    text = "".join(
        block.get("text", "")
        for block in data.get("content", [])
        if block.get("type") == "text"
    )
    if not text.strip():
        raise LLMParseError("LLM 返回内容为空(无 text 块)")
    return text


async def parse_case(text: str) -> dict:
    """把自由格式剧本解析成结构化案例 dict(不落库,供预览)。

    失败时把不合法输出回喂给模型重试一次;仍失败抛 LLMParseError。
    """
    if not is_configured():
        raise LLMNotConfiguredError("未配置 LLM(LLM_BASE_URL/LLM_API_KEY/LLM_MODEL)")

    system = _load_prompt()
    messages: list[dict] = [{"role": "user", "content": wrap_user_content(text)}]
    last_err: Optional[str] = None
    raw = ""
    for _ in range(2):
        try:
            raw = await _chat(system, messages)
            return _normalize(_extract_json(raw))
        except (LLMParseError, CaseLoadError, KeyError, TypeError, ValueError) as exc:
            last_err = str(exc)
            logger.warning("LLM 剧本解析失败,重试一次: %s", last_err)
            # 回喂不合法输出(Anthropic 需 user/assistant 交替)
            if raw:
                messages.append({"role": "assistant", "content": raw})
                messages.append({"role": "user", "content": f"上次输出不合法:{last_err}。请重新只输出合法 JSON。"})
            else:
                # 模型没吐出文本:重置为单条 user,避免连续 user / 空 assistant
                messages = [{"role": "user", "content": f"{wrap_user_content(text)}\n\n(上次无有效输出,原因:{last_err})请重新只输出合法 JSON。"}]
    raise LLMParseError(f"LLM 解析重试后仍失败: {last_err}")