"""测试剧本加载器"""
import pytest
import json
import shutil
from pathlib import Path
from backend.case_loader import (
    CaseConfig, NpcConfig, RoundConfig, EvaluatorRule,
    CaseLoader, CaseLoadError
)


@pytest.fixture
def fake_case_dir(tmp_path):
    """创建临时剧本目录结构"""
    case_dir = tmp_path / "case_test"
    case_dir.mkdir()
    npcs_dir = case_dir / "npcs"
    npcs_dir.mkdir()

    # case.json
    (case_dir / "case.json").write_text(json.dumps({
        "case_id": "case_test",
        "title": "测试案件",
        "summary": "这是一个测试",
        "difficulty": "beginner",
        "difficulty_label": "初级",
        "estimated_minutes": 10,
        "tags": ["测试"],
    }))

    # npcs/consumer.json
    (npcs_dir / "consumer.json").write_text(json.dumps({
        "npc_id": "consumer",
        "name": "测试消费者",
        "display_name": "消费者",
        "role_label": "消费者",
        "voice": "voice-1",
        "avatar": "assets/consumer.png",
        "system_prompt": "你是消费者",
    }))

    # npcs/operator.json
    (npcs_dir / "operator.json").write_text(json.dumps({
        "npc_id": "operator",
        "name": "测试经营者",
        "display_name": "经营者",
        "role_label": "经营者",
        "voice": "voice-2",
        "avatar": "assets/operator.png",
        "system_prompt": "你是经营者",
    }))

    # npcs/evaluator.json
    (npcs_dir / "evaluator.json").write_text(json.dumps({
        "npc_id": "evaluator",
        "name": "评委",
        "display_name": None,
        "role_label": "评委",
        "voice": None,
        "avatar": None,
        "system_prompt": "你是评委",
        "turn_detection": "null",
        "always_silent": True,
    }))

    # rounds.json
    (case_dir / "rounds.json").write_text(json.dumps({
        "rounds": [
            {
                "id": 1,
                "title": "开场",
                "mediator_goal": "开场",
                "expected_actions": ["开场"],
                "completion_signals": ["开场完成"],
                "evaluator_rules": [],
            }
        ]
    }))

    return case_dir


def test_load_valid_case(fake_case_dir):
    """加载合法的剧本应返回 CaseConfig"""
    # 创建一个独立的 scripts 目录,把 case_test 复制进去
    scripts_dir = fake_case_dir.parent / "scripts"
    scripts_dir.mkdir(exist_ok=True)
    target = scripts_dir / "case_test"
    if target.exists():
        shutil.rmtree(target)
    shutil.copytree(fake_case_dir, target)

    loader = CaseLoader(scripts_dir=scripts_dir)
    config = loader.load("case_test")

    assert config.case_id == "case_test"
    assert config.title == "测试案件"
    assert len(config.npcs) == 3
    assert "consumer" in config.npcs
    assert "operator" in config.npcs
    assert "evaluator" in config.npcs
    assert config.npcs["consumer"].name == "测试消费者"
    assert config.npcs["evaluator"].always_silent is True
    assert len(config.rounds) == 1


def test_load_missing_case_raises(tmp_path):
    """加载不存在的剧本应抛错"""
    loader = CaseLoader(scripts_dir=tmp_path)
    with pytest.raises(CaseLoadError, match="not found"):
        loader.load("nonexistent")


def test_load_missing_npc_raises(fake_case_dir, tmp_path):
    """缺少必需 NPC 应抛错"""
    (fake_case_dir / "npcs" / "operator.json").unlink()
    scripts_dir = tmp_path / "scripts"
    scripts_dir.mkdir(exist_ok=True)
    target = scripts_dir / "case_test"
    if target.exists():
        shutil.rmtree(target)
    shutil.copytree(fake_case_dir, target)
    loader = CaseLoader(scripts_dir=scripts_dir)
    with pytest.raises(CaseLoadError, match="operator"):
        loader.load("case_test")


def test_list_all_cases(tmp_path):
    """list_all 应返回所有 case 目录"""
    # 创建两个 case 目录
    for name in ["case_a", "case_b"]:
        d = tmp_path / name
        d.mkdir()
        (d / "case.json").write_text(json.dumps({
            "case_id": name,
            "title": name,
            "summary": "",
            "difficulty": "beginner",
            "difficulty_label": "初级",
            "estimated_minutes": 5,
            "tags": [],
        }))
        (d / "npcs").mkdir()
        for npc in ["consumer", "operator", "evaluator"]:
            (d / "npcs" / f"{npc}.json").write_text(json.dumps({
                "npc_id": npc, "name": npc, "display_name": npc,
                "role_label": npc, "voice": None, "avatar": None,
                "system_prompt": "test",
            }))
        (d / "rounds.json").write_text(json.dumps({"rounds": []}))

    loader = CaseLoader(scripts_dir=tmp_path)
    cases = loader.list_all()
    assert len(cases) == 2
    case_ids = {c.case_id for c in cases}
    assert case_ids == {"case_a", "case_b"}