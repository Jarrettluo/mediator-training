"""测试 EvaluatorAgent"""
import time
import pytest
from backend.evaluator import EvaluatorAgent, EvaluatorHint
from backend.round_tracker import RoundTracker
from backend.transcript_log import TranscriptLog, TranscriptEntry
from backend.case_loader import RoundConfig, EvaluatorRule


@pytest.fixture
def tracker():
    rounds = [
        RoundConfig(
            id=1, title="开场",
            completion_signals=[],
            evaluator_rules=[
                EvaluatorRule(
                    id="r1_no_opening", trigger="mediator_first_utterance",
                    condition="not_contains_any(['调解员', '我是本次调解'])",
                    severity="warn", message="应先做调解员开场声明"
                )
            ],
        )
    ]
    return RoundTracker(rounds)


def test_emits_hint_when_rule_matches(tracker):
    """规则匹配时返回 hint"""
    log = TranscriptLog("sess_001")
    agent = EvaluatorAgent(tracker, log, cooldown_seconds=0)  # 无冷却
    hints = agent.on_mediator_utterance("请消费者陈述一下")
    assert len(hints) == 1
    assert hints[0].rule_id == "r1_no_opening"
    assert hints[0].severity == "warn"


def test_no_hint_when_rule_passes(tracker):
    """规则不匹配时(开场声明充分)不应触发"""
    log = TranscriptLog("sess_001")
    agent = EvaluatorAgent(tracker, log, cooldown_seconds=0)
    hints = agent.on_mediator_utterance("我是本次调解的调解员,依据民法典")
    assert len(hints) == 0


def test_cooldown_prevents_repeat(tracker):
    """30 秒内同规则不重复触发"""
    log = TranscriptLog("sess_001")
    agent = EvaluatorAgent(tracker, log, cooldown_seconds=30)
    h1 = agent.on_mediator_utterance("请消费者陈述")
    h2 = agent.on_mediator_utterance("请消费者补充")
    assert len(h1) == 1
    assert len(h2) == 0  # 冷却中


def test_hint_dataclass_fields():
    """hint 字段完整性"""
    h = EvaluatorHint(
        rule_id="r1", severity="warn", message="test", round=1
    )
    assert h.rule_id == "r1"
    assert h.severity == "warn"
    assert h.round == 1