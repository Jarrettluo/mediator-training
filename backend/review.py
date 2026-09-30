"""AI 训练评审 - 用 LLM 对一整场调解训练打「分维度评分」。

数据流:会话结束(freeze)后由 main.py 调 schedule_review() 触发;这里读数据库里的
transcript + 案例(cases/case_npcs),把「案例人设里的让步阶梯/硬底线」当评审标尺,
交给 Anthropic 兼容 /v1/messages 打分,结果写回 session_reviews 表。

评审是 best-effort:LLM 未配置、transcript 无调解员发言、或 LLM 输出非法重试后仍失败,
都不会影响结束流程 —— 只是详情页显示「未评分」或「评分失败」。
"""
import asyncio
import json
import logging
from pathlib import Path
from typing import Optional

import httpx

from backend import llm
from backend.config import settings
from backend.db import (
    get_case_from_db,
    get_review,
    get_session,
    get_session_transcript,
    upsert_review,
)

logger = logging.getLogger(__name__)

_PROMPT_PATH = Path(__file__).parent / "prompts" / "review.txt"

# 评审维度(固定命名,系统下发,LLM 只填分)。前端按返回的 name/score 渲染,
# 不写死维度名,以后加维度不用动前端。
REVIEW_DIMENSIONS = [
    {"name": "立场把握", "description": "是否准确理解消费者诉求与经营者底线"},
    {"name": "让步推进", "description": "是否有效引导双方逐级让步、逼近协议"},
    {"name": "沟通与中立", "description": "表达清晰、有同理心、不偏袒任何一方"},
    {"name": "结案推进", "description": "是否澄清事实、提出方案、促成一致"},
]

ROLE_LABELS = {"mediator": "调解员", "consumer": "消费者", "operator": "经营者"}


def _load_prompt() -> str:
    return _PROMPT_PATH.read_text(encoding="utf-8")


def _dimensions_block() -> str:
    lines = ["评审维度（固定，必须逐个评分）："]
    for d in REVIEW_DIMENSIONS:
        lines.append(f"- {d['name']}：{d['description']}")
    return "\n".join(lines)


def _build_case_context(case: dict) -> str:
    """把案例(dict,来自 get_case_from_db)拼成人设背景文本。"""
    title = case.get("title") or case.get("case_id") or "未命名案例"
    parts = [f"案例标题：{title}"]
    if case.get("summary"):
        parts.append(f"案情概述：{case['summary']}")
    for npc in case.get("npcs", []):
        sp = (npc.get("system_prompt") or "").strip()
        label = npc.get("role_label") or npc.get("npc_id") or "角色"
        if sp:
            parts.append(f"【{label}人设】\n{sp}")
    return "\n\n".join(parts)


def _format_transcript(transcript: list[dict]) -> str:
    """把 transcript 行拼成「角色: 文本」的对话记录。"""
    lines = []
    for e in transcript:
        role = e.get("role")
        label = ROLE_LABELS.get(role, role or "未知")
        text = (e.get("text") or "").strip()
        if text:
            lines.append(f"{label}：{text}")
    return "\n".join(lines)


def _has_mediator_speech(transcript: list[dict]) -> bool:
    return any(
        e.get("role") == "mediator" and (e.get("text") or "").strip()
        for e in transcript
    )


def _normalize(data: dict) -> dict:
    """把 LLM 顶层输出规整成入库 payload:校验 score、逐维度打分、意见与建议。"""
    if not isinstance(data, dict):
        raise llm.LLMParseError("评审输出不是 JSON 对象")

    score = data.get("score")
    if isinstance(score, bool) or not isinstance(score, (int, float)):
        raise llm.LLMParseError("缺少合法的 score")
    score = int(round(float(score)))
    if not 0 <= score <= 100:
        raise llm.LLMParseError("score 超出 0~100")

    dims_raw = data.get("dimensions")
    if not isinstance(dims_raw, list):
        raise llm.LLMParseError("缺少 dimensions 数组")
    by_name = {d.get("name"): d for d in dims_raw if isinstance(d, dict)}

    dimensions = []
    for spec in REVIEW_DIMENSIONS:
        name = spec["name"]
        item = by_name.get(name)
        if not item:
            raise llm.LLMParseError(f"缺少维度「{name}」")
        ds = item.get("score")
        if isinstance(ds, bool) or not isinstance(ds, (int, float)):
            raise llm.LLMParseError(f"维度「{name}」缺少合法的分")
        d_score = int(round(float(ds)))
        if not 0 <= d_score <= 100:
            raise llm.LLMParseError(f"维度「{name}」分超出 0~100")
        dimensions.append({
            "name": name,
            "score": d_score,
            "comment": str(item.get("comment") or "").strip(),
        })

    opinion = str(data.get("opinion") or "").strip()
    suggestions = str(data.get("suggestions") or "").strip()
    if not opinion:
        raise llm.LLMParseError("缺少 opinion")
    if not suggestions:
        raise llm.LLMParseError("缺少 suggestions")

    return {
        "score": score,
        "dimensions": dimensions,
        "opinion": opinion,
        "suggestions": suggestions,
    }


async def score_session(case: Optional[dict], transcript: list[dict]) -> dict:
    """用 LLM 给一场训练打分,返回 {score, dimensions, opinion, suggestions}。

    失败时把不合法输出回喂重试一次;仍失败抛 LLMParseError。LLM 未配置抛
    LLMNotConfiguredError。
    """
    if not llm.is_configured():
        raise llm.LLMNotConfiguredError("未配置 LLM")

    system = _load_prompt().rstrip() + "\n\n" + _dimensions_block()
    user_content = llm.wrap_user_content(
        _build_case_context(case or {}) + "\n\n【对话记录】\n" + _format_transcript(transcript)
    )
    messages: list[dict] = [{"role": "user", "content": user_content}]

    last_err: Optional[str] = None
    raw = ""
    for _ in range(2):
        try:
            raw = await llm._chat(system, messages)
            return _normalize(llm._extract_json(raw))
        except (llm.LLMParseError, KeyError, TypeError, ValueError) as exc:
            last_err = str(exc)
            logger.warning("LLM 评审解析失败,重试一次: %s", last_err)
            if raw:
                messages.append({"role": "assistant", "content": raw})
                messages.append({
                    "role": "user",
                    "content": f"上次输出不合法：{last_err}。请重新只输出合法 JSON。",
                })
            else:
                messages = [{
                    "role": "user",
                    "content": f"{user_content}\n\n(上次无有效输出，原因：{last_err})请重新只输出合法 JSON。",
                }]
    raise llm.LLMParseError(f"LLM 评审重试后仍失败: {last_err}")


async def run_review(session_id: str) -> None:
    """为已结束的会话生成评分并落库。best-effort,永不向上抛出。"""
    try:
        session = await asyncio.to_thread(get_session, session_id)
        if not session:
            return
        # 幂等:已评完(如 end 与 reaper 双触发)就不再重复调 LLM。
        existing = await asyncio.to_thread(get_review, session_id)
        if existing and existing["status"] == "done":
            return
        case = await asyncio.to_thread(get_case_from_db, session["case_id"])
        transcript = await asyncio.to_thread(get_session_transcript, session_id)
        if not _has_mediator_speech(transcript):
            logger.info("review skipped %s: 无调解员发言", session_id[:8])
            return
        if not llm.is_configured():
            logger.info("review skipped %s: LLM 未配置", session_id[:8])
            return

        # 先落 pending,让前端在评分期间显示「评分中」,LLM 未跑完也能区分「无评分」。
        await asyncio.to_thread(upsert_review, session_id, "pending", None, [], "", "", None)
        try:
            result = await score_session(case, transcript)
        except (llm.LLMParseError, llm.LLMNotConfiguredError, httpx.HTTPError, json.JSONDecodeError) as exc:
            await asyncio.to_thread(
                upsert_review, session_id, "failed", None, [], "", "", settings.llm_model
            )
            logger.warning("review failed %s: %s", session_id[:8], exc)
            return

        await asyncio.to_thread(
            upsert_review,
            session_id,
            "done",
            result["score"],
            result["dimensions"],
            result["opinion"],
            result["suggestions"],
            settings.llm_model,
        )
        logger.info("review done %s: score=%d", session_id[:8], result["score"])
    except Exception:
        logger.exception("review unexpected error for %s", session_id)


# 进程内 in-flight 去重:end 与 reaper 等调用点可能并发触发同一会话的评审,
# 靠它避免双跑(双倍 LLM 成本 + last-write-wins)。重启后由 DB 层 status=='done' 兜底。
_in_flight: set[str] = set()


def schedule_review(session_id: str) -> None:
    """fire-and-forget 触发评分(后台任务),不阻塞会话结束流程。进程内去重防双跑。"""
    if session_id in _in_flight:
        return
    _in_flight.add(session_id)

    async def _run():
        try:
            await run_review(session_id)
        finally:
            _in_flight.discard(session_id)

    asyncio.create_task(_run())