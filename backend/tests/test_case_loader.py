"""测试剧本加载器:磁盘解析(load_from_dir)、DB 读写、种子导入、上传 payload 校验。

Cases 从 DB 读(load/list_all),磁盘仅作种子(seed_from_scripts → upsert)。"""
import json
import pytest
from pathlib import Path

from backend import db
from backend.case_loader import (
    CaseLoader,
    CaseLoadError,
    assert_concession_ladder,
    case_config_from_payload,
    normalize_difficulty,
)


def _ladder_prompt(npc_id: str) -> str:
    """返回含四段让步阶梯的合法 system_prompt。"""
    stance = "消费者要求退一赔三" if npc_id == "consumer" else "经营者只肯退货款"
    return (
        f"【立场】{stance}\n"
        "【让步阶梯】第 1 级：调解员先安抚情绪 → 态度软化；\n"
        "第 2 级：调解员给出补偿方案 → 同意部分让步；\n"
        "第 3 级：方案达到预期 → 接受调解。\n"
        "【硬底线】绝不让步到底线以下。\n"
        "【不许做的事】无调解员点名不得主动发言、不得辱骂。\n"
        "输出格式：口语化、数字读汉字。\n"
        "【硬性约束】无调解员点名不得主动发言。"
    )


@pytest.fixture
def isolated_db(tmp_path, monkeypatch):
    """把 sqlite 指到临时文件并建表,保证用例间互不污染。"""
    from backend.config import settings
    monkeypatch.setattr(settings, "sqlite_path", str(tmp_path / "test.db"))
    db.init_db()
    yield
    db.reset_db()


def _make_case_dir(root: Path, case_id: str) -> Path:
    """构造一份合法磁盘剧本(含让步阶梯),供磁盘解析 / 种子导入用例。"""
    case_dir = root / case_id
    (case_dir / "npcs").mkdir(parents=True)
    (case_dir / "case.json").write_text(json.dumps({
        "case_id": case_id, "title": "测试案件", "summary": "测试",
        "difficulty": "beginner", "difficulty_label": "初级",
        "estimated_minutes": 10, "tags": ["测试"],
    }, ensure_ascii=False), encoding="utf-8")
    for npc_id in ("consumer", "operator"):
        (case_dir / "npcs" / f"{npc_id}.json").write_text(json.dumps({
            "npc_id": npc_id, "name": npc_id, "display_name": npc_id,
            "role_label": npc_id, "voice": None, "avatar": None,
            "system_prompt": _ladder_prompt(npc_id),
        }, ensure_ascii=False), encoding="utf-8")
    return case_dir


# ---------- 磁盘解析(load_from_dir) ----------

def test_load_from_dir(tmp_path):
    _make_case_dir(tmp_path, "case_test")
    loader = CaseLoader(scripts_dir=tmp_path)
    config = loader.load_from_dir("case_test")

    assert config.case_id == "case_test"
    assert config.title == "测试案件"
    assert set(config.npcs) == {"consumer", "operator"}
    assert config.npcs["consumer"].name == "consumer"
    assert config.npcs["operator"].turn_detection == "server_vad"  # 缺省值


def test_load_from_dir_missing_raises(tmp_path):
    loader = CaseLoader(scripts_dir=tmp_path)
    with pytest.raises(CaseLoadError, match="not found"):
        loader.load_from_dir("nonexistent")


def test_load_from_dir_missing_npc_raises(tmp_path):
    case_dir = _make_case_dir(tmp_path, "case_test")
    (case_dir / "npcs" / "operator.json").unlink()
    loader = CaseLoader(scripts_dir=tmp_path)
    with pytest.raises(CaseLoadError, match="operator"):
        loader.load_from_dir("case_test")


# ---------- 种子导入 + DB 读写 ----------

def test_seed_and_db_roundtrip(tmp_path, isolated_db):
    _make_case_dir(tmp_path, "case_seed")
    loader = CaseLoader(scripts_dir=tmp_path)
    assert loader.seed_from_scripts() == 1

    cases = loader.list_all()  # 从 DB 读
    assert [c.case_id for c in cases] == ["case_seed"]
    loaded = loader.load("case_seed")
    assert loaded.title == "测试案件"
    assert set(loaded.npcs) == {"consumer", "operator"}


def test_seed_missing_ladder_fails(tmp_path, isolated_db):
    """种子缺四段让步阶梯应 fail-fast,而不是静默导入。"""
    case_dir = _make_case_dir(tmp_path, "case_bad")
    (case_dir / "npcs" / "consumer.json").write_text(json.dumps({
        "npc_id": "consumer", "name": "consumer", "role_label": "consumer",
        "system_prompt": "没有阶梯",
    }, ensure_ascii=False), encoding="utf-8")
    loader = CaseLoader(scripts_dir=tmp_path)
    with pytest.raises(CaseLoadError, match="让步阶梯"):
        loader.seed_from_scripts()


def test_load_missing_case_raises(isolated_db):
    with pytest.raises(CaseLoadError, match="not found"):
        CaseLoader().load("nonexistent")


def test_list_all_empty(isolated_db):
    assert CaseLoader().list_all() == []


# ---------- helpers ----------

def test_normalize_difficulty():
    assert normalize_difficulty("advanced", "") == ("advanced", "高级")
    assert normalize_difficulty("", "中级") == ("intermediate", "中级")
    assert normalize_difficulty("", "") == ("intermediate", "中级")


def test_assert_concession_ladder():
    assert_concession_ladder(_ladder_prompt("consumer"))  # 不抛
    with pytest.raises(CaseLoadError):
        assert_concession_ladder("没有阶梯")


# ---------- 上传 payload 校验 ----------

def _payload() -> dict:
    return {
        "case_id": "case_up",
        "title": "上传案例",
        "summary": "摘要",
        "difficulty": "advanced",
        "difficulty_label": "高级",
        "estimated_minutes": 20,
        "tags": ["预付卡"],
        "npcs": [
            {
                "npc_id": "consumer", "name": "王女士", "display_name": "消费者",
                "role_label": "消费者", "voice": None, "avatar": None,
                "system_prompt": _ladder_prompt("consumer"),
            },
            {
                "npc_id": "operator", "name": "陈总", "display_name": "经营者",
                "role_label": "经营者", "voice": None, "avatar": None,
                "system_prompt": _ladder_prompt("operator"),
            },
        ],
    }


def test_case_config_from_payload_valid():
    case = case_config_from_payload(_payload())
    assert case.case_id == "case_up"
    assert case.difficulty == "advanced"
    assert case.difficulty_label == "高级"
    assert set(case.npcs) == {"consumer", "operator"}


def test_case_config_from_payload_missing_npc():
    p = _payload()
    p["npcs"] = p["npcs"][:1]
    with pytest.raises(CaseLoadError, match="两个对象"):
        case_config_from_payload(p)


def test_case_config_from_payload_bad_npc_id():
    p = _payload()
    p["npcs"][0]["npc_id"] = "boss"
    with pytest.raises(CaseLoadError, match="consumer/operator"):
        case_config_from_payload(p)


def test_case_config_from_payload_missing_ladder():
    p = _payload()
    p["npcs"][0]["system_prompt"] = "没有阶梯"
    with pytest.raises(CaseLoadError, match="让步阶梯"):
        case_config_from_payload(p)


def test_case_config_from_payload_forces_turn_detection():
    """上传 payload 里的 turn_detection 必须被强制覆盖为 server_vad。"""
    p = _payload()
    p["npcs"][0]["turn_detection"] = "manual"
    p["npcs"][1]["turn_detection"] = "smart_turn"
    case = case_config_from_payload(p)
    assert all(n.turn_detection == "server_vad" for n in case.npcs.values())


# ---------- 真实剧本种子(回归:四段阶梯 + DB 读回) ----------

def test_real_scripts_have_concession_ladder(isolated_db):
    """两份真实剧本经种子导入后从 DB 读回,仍含让步阶梯四段。"""
    loader = CaseLoader()  # scripts_dir 指向项目根 scripts/
    loader.seed_from_scripts()
    cases = loader.list_all()
    case_ids = {c.case_id for c in cases}
    assert {"case_art_closure", "case_minor_phone"} <= case_ids
    for case in cases:
        for npc in case.npcs.values():
            assert "【立场】" in npc.system_prompt
            assert "【让步阶梯" in npc.system_prompt
            assert "【硬底线】" in npc.system_prompt
            assert "【不许做的事】" in npc.system_prompt