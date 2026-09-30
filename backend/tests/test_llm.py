"""测试 LLM 解析模块(httpx/_chat 打桩,不真实联网)。"""
import json
import pytest
from unittest.mock import patch, AsyncMock, MagicMock

from backend import llm
from backend.case_loader import CaseLoadError
from backend.config import settings


@pytest.fixture
def configured(monkeypatch):
    monkeypatch.setattr(settings, "llm_base_url", "https://api.example.com")
    monkeypatch.setattr(settings, "llm_api_key", "sk-test")
    monkeypatch.setattr(settings, "llm_model", "test-model")


def _ladder(npc_id: str) -> str:
    stance = "消费者要求退一赔三" if npc_id == "consumer" else "经营者只肯退货"
    return (
        f"【立场】{stance}\n"
        "【让步阶梯】第 1 级：调解员先安抚 → 软化；\n"
        "第 2 级：调解员给方案 → 让步；\n"
        "第 3 级：方案达标 → 接受。\n"
        "【硬底线】绝不让步到底线以下。\n"
        "【不许做的事】无点名不发言。\n"
        "输出格式：口语化、数字读汉字。\n"
        "【硬性约束】无点名不发言。"
    )


def _valid_llm_json() -> str:
    return json.dumps({
        "title": "未成年人买手机",
        "summary": "简述",
        "difficulty": "intermediate",
        "difficulty_label": "中级",
        "estimated_minutes": 18,
        "tags": ["未成年人", "买卖合同"],
        "consumer": {
            "name": "家长", "display_name": "消费者", "role_label": "消费者",
            "voice": None, "avatar": None,
            "initial_demand": "全额退款", "bottom_line": "至少退八成",
            "non_negotiables": ["不退手机"], "system_prompt": _ladder("consumer"),
            "turn_detection": "manual",  # 应被强制覆盖为 server_vad
        },
        "operator": {
            "name": "店长", "display_name": "经营者", "role_label": "经营者",
            "voice": None, "avatar": None,
            "initial_demand": "不退", "bottom_line": "可以换货",
            "non_negotiables": ["不退现金"], "system_prompt": _ladder("operator"),
        },
    }, ensure_ascii=False)


def test_is_configured(configured):
    assert llm.is_configured() is True


@pytest.mark.asyncio
async def test_parse_case_ok(configured):
    with patch.object(llm, "_chat", new=AsyncMock(return_value=_valid_llm_json())):
        result = await llm.parse_case("案情")

    assert result["title"] == "未成年人买手机"
    assert result["difficulty"] == "intermediate"
    assert len(result["npcs"]) == 2
    consumer = next(n for n in result["npcs"] if n["npc_id"] == "consumer")
    assert consumer["turn_detection"] == "server_vad"  # 强制覆盖 LLM 的 manual
    assert "【立场】" in consumer["system_prompt"]


@pytest.mark.asyncio
async def test_parse_case_not_configured(monkeypatch):
    monkeypatch.setattr(settings, "llm_base_url", "")
    monkeypatch.setattr(settings, "llm_api_key", "")
    monkeypatch.setattr(settings, "llm_model", "")
    with pytest.raises(llm.LLMNotConfiguredError):
        await llm.parse_case("案情")


@pytest.mark.asyncio
async def test_parse_case_retries_then_succeeds(configured):
    bad = "not json at all"
    mock = AsyncMock(side_effect=[bad, _valid_llm_json()])
    with patch.object(llm, "_chat", mock):
        result = await llm.parse_case("案情")

    assert result["title"] == "未成年人买手机"
    assert mock.await_count == 2  # 重试一次


@pytest.mark.asyncio
async def test_parse_case_retries_then_fails(configured):
    mock = AsyncMock(side_effect=["``json bad", "still bad"])
    with patch.object(llm, "_chat", mock):
        with pytest.raises(llm.LLMParseError):
            await llm.parse_case("案情")
    assert mock.await_count == 2


def test_extract_json_strips_fence():
    assert llm._extract_json('```json\n{"a": 1}\n```') == {"a": 1}
    assert llm._extract_json('  {"a": 1}  ') == {"a": 1}


def test_extract_json_invalid():
    with pytest.raises(llm.LLMParseError):
        llm._extract_json("no json here")


def test_normalize_npc_missing_ladder():
    with pytest.raises(CaseLoadError):
        llm._normalize_npc("consumer", {"system_prompt": "没有阶梯"})


@pytest.mark.asyncio
async def test_chat_uses_anthropic_format(configured):
    """_chat 必须走 Anthropic /v1/messages + x-api-key + 关闭 thinking。"""
    fake_resp = MagicMock()
    fake_resp.json.return_value = {"content": [{"type": "text", "text": "{\"a\":1}"}]}

    fake_client = AsyncMock()
    fake_client.post = AsyncMock(return_value=fake_resp)
    fake_acm = MagicMock()
    fake_acm.__aenter__ = AsyncMock(return_value=fake_client)
    fake_acm.__aexit__ = AsyncMock(return_value=False)

    with patch.object(llm.httpx, "AsyncClient", return_value=fake_acm):
        result = await llm._chat("SYS", [{"role": "user", "content": "hi"}])

    assert result == '{"a":1}'
    url = fake_client.post.call_args.args[0]
    assert url.endswith("/v1/messages")
    payload = fake_client.post.call_args.kwargs["json"]
    assert payload["system"] == "SYS"
    assert payload["thinking"] == {"type": "disabled"}
    assert fake_client.post.call_args.kwargs["headers"]["x-api-key"] == "sk-test"


@pytest.mark.asyncio
async def test_chat_raises_when_no_text_block(configured):
    """只含 thinking、不含 text 块时应抛 LLMParseError。"""
    fake_resp = MagicMock()
    fake_resp.json.return_value = {"content": [{"type": "thinking", "thinking": "..."}]}
    fake_client = AsyncMock()
    fake_client.post = AsyncMock(return_value=fake_resp)
    fake_acm = MagicMock()
    fake_acm.__aenter__ = AsyncMock(return_value=fake_client)
    fake_acm.__aexit__ = AsyncMock(return_value=False)

    with patch.object(llm.httpx, "AsyncClient", return_value=fake_acm):
        with pytest.raises(llm.LLMParseError, match="无 text"):
            await llm._chat("SYS", [{"role": "user", "content": "hi"}])


# ---------- prompt 注入分隔 ----------

def test_wrap_user_content():
    assert llm.wrap_user_content("x") == "<user_content>\nx\n</user_content>"


@pytest.mark.asyncio
async def test_parse_case_wraps_text_in_user_content(configured):
    """用户数据应被 <user_content> 分隔符包裹,配合 prompt 数据指令防注入。"""
    captured = {}

    async def fake_chat(system, messages):
        captured["messages"] = [dict(m) for m in messages]
        return _valid_llm_json()

    with patch.object(llm, "_chat", new=fake_chat):
        await llm.parse_case("案情")

    first_user = captured["messages"][0]["content"]
    assert first_user.startswith("<user_content>")
    assert "案情" in first_user
    assert first_user.endswith("</user_content>")