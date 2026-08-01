"""测试 RoundTracker"""
import pytest
from backend.round_tracker import RoundTracker
from backend.case_loader import RoundConfig, EvaluatorRule


def make_round(round_id, signals, rules=None):
    return RoundConfig(
        id=round_id,
        title=f"第{round_id}回合",
        completion_signals=signals,
        evaluator_rules=rules or [],
    )


def test_initial_round_is_one():
    """初始回合应为 1"""
    rounds = [make_round(1, ["开场完成"]), make_round(2, ["释法完成"])]
    tracker = RoundTracker(rounds)
    assert tracker.current_round == 1


def test_advance_increments_round():
    """advance 应推进到下一回合"""
    rounds = [make_round(1, []), make_round(2, []), make_round(3, [])]
    tracker = RoundTracker(rounds)
    tracker.advance()
    assert tracker.current_round == 2
    tracker.advance()
    assert tracker.current_round == 3


def test_advance_stops_at_last_round():
    """最后一回合再 advance 应停留"""
    rounds = [make_round(1, []), make_round(2, [])]
    tracker = RoundTracker(rounds)
    tracker.advance()  # 2
    tracker.advance()  # 2 (边界)
    assert tracker.current_round == 2


def test_rollback_decrements_round():
    """rollback 应回退到上一回合"""
    rounds = [make_round(1, []), make_round(2, []), make_round(3, [])]
    tracker = RoundTracker(rounds)
    tracker.advance()  # 2
    tracker.advance()  # 3
    tracker.rollback()  # 2
    assert tracker.current_round == 2


def test_rollback_stops_at_first_round():
    """第一回合再 rollback 应停留"""
    rounds = [make_round(1, []), make_round(2, [])]
    tracker = RoundTracker(rounds)
    tracker.rollback()
    assert tracker.current_round == 1


def test_update_with_transcript_detects_signal():
    """update_with_transcript 应匹配当前回合的 completion_signals"""
    rounds = [
        make_round(1, ["确认基本事实"]),
        make_round(2, ["已释明 563 条"]),
    ]
    tracker = RoundTracker(rounds)

    matched = tracker.update_with_transcript("operator", "好的,我们确认基本事实")
    assert matched is True
    assert tracker.current_round == 2


def test_update_with_transcript_no_match():
    """不匹配时应返回 False, 不推进"""
    rounds = [make_round(1, ["确认基本事实"])]
    tracker = RoundTracker(rounds)
    matched = tracker.update_with_transcript("mediator", "请消费者陈述")
    assert matched is False
    assert tracker.current_round == 1


def test_evaluator_rules_for_current_round():
    """get_current_rules 应返回当前回合的规则"""
    rule1 = EvaluatorRule(id="r1", trigger="x", condition="y", severity="warn", message="m1")
    rule2 = EvaluatorRule(id="r2", trigger="x", condition="y", severity="info", message="m2")
    rounds = [
        make_round(1, [], rules=[rule1]),
        make_round(2, [], rules=[rule2]),
    ]
    tracker = RoundTracker(rounds)
    assert tracker.get_current_rules() == [rule1]
    tracker.advance()
    assert tracker.get_current_rules() == [rule2]