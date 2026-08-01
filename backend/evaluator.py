"""评委 Agent - 规则匹配 + 冷却, 触发提示"""
import logging
import re
import time
from dataclasses import dataclass, field
from typing import Optional

from backend.round_tracker import RoundTracker
from backend.transcript_log import TranscriptLog

logger = logging.getLogger(__name__)


@dataclass
class EvaluatorHint:
    """单条评委提示"""
    rule_id: str
    severity: str  # "info" / "warn" / "critical"
    message: str
    round: int


class EvaluatorAgent:
    """监听调解员发言, 触发当前回合的规则提示。"""

    def __init__(self, tracker: RoundTracker, log: TranscriptLog, cooldown_seconds: int = 30):
        self._tracker = tracker
        self._log = log
        self._cooldown = cooldown_seconds
        self._last_fired: dict[str, float] = {}  # rule_id -> timestamp

    def on_mediator_utterance(self, text: str) -> list[EvaluatorHint]:
        """调解员发言后调用, 返回触发的提示列表。

        Args:
            text: 调解员转写文本

        Returns:
            触发的 EvaluatorHint 列表(可能为空)
        """
        hints = []
        current_round = self._tracker.current_round
        for rule in self._tracker.get_current_rules():
            if self._is_cooled_down(rule.id):
                continue
            if self._evaluate_condition(rule.condition, text):
                hint = EvaluatorHint(
                    rule_id=rule.id,
                    severity=rule.severity,
                    message=rule.message,
                    round=current_round,
                )
                hints.append(hint)
                self._last_fired[rule.id] = time.time()
                logger.info(f"EvaluatorAgent: fired rule {rule.id} (round {current_round})")
        return hints

    def _is_cooled_down(self, rule_id: str) -> bool:
        """检查规则是否在冷却中"""
        last = self._last_fired.get(rule_id)
        if last is None:
            return False
        return (time.time() - last) < self._cooldown

    def _evaluate_condition(self, condition: str, text: str) -> bool:
        """极简的条件求值。

        支持的语法:
        - not_contains_any(['kw1', 'kw2', ...])  文本不包含任一关键词
        - contains_any(['kw1', 'kw2', ...])      文本包含任一关键词
        - contains_all(['kw1', 'kw2', ...])      文本包含所有关键词

        Args:
            condition: 条件字符串
            text: 待检测文本

        Returns:
            是否满足触发条件
        """
        text_lower = text.lower()
        m = re.match(r"(\w+)\((.+)\)", condition.strip())
        if not m:
            logger.warning(f"Unknown condition syntax: {condition}")
            return False
        op, args_str = m.group(1), m.group(2)
        # 解析 ['kw1', 'kw2']
        keywords = re.findall(r"'([^']+)'|\"([^\"]+)\"", args_str)
        keywords = [a or b for a, b in keywords]
        keywords_lower = [k.lower() for k in keywords]

        if op == "not_contains_any":
            return not any(k in text_lower for k in keywords_lower)
        elif op == "contains_any":
            return any(k in text_lower for k in keywords_lower)
        elif op == "contains_all":
            return all(k in text_lower for k in keywords_lower)
        else:
            logger.warning(f"Unknown operator: {op}")
            return False