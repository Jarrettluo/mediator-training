"""回合状态追踪 - 后端, UI 不显"""
import logging
from typing import Optional

from backend.case_loader import RoundConfig, EvaluatorRule

logger = logging.getLogger(__name__)


class RoundTracker:
    """追踪当前回合(1..N), 监听 completion_signals 自动推进。"""

    def __init__(self, rounds: list[RoundConfig]):
        if not rounds:
            raise ValueError("rounds 不能为空")
        self._rounds = sorted(rounds, key=lambda r: r.id)
        self.current_round: int = self._rounds[0].id

    def advance(self) -> None:
        """推进到下一回合(边界: 最后一回合不再推进)"""
        current_idx = self._index_of(self.current_round)
        if current_idx < len(self._rounds) - 1:
            self.current_round = self._rounds[current_idx + 1].id
            logger.info(f"RoundTracker: advanced to round {self.current_round}")

    def rollback(self) -> None:
        """回退到上一回合(边界: 第一回合不再回退)"""
        current_idx = self._index_of(self.current_round)
        if current_idx > 0:
            self.current_round = self._rounds[current_idx - 1].id
            logger.info(f"RoundTracker: rolled back to round {self.current_round}")

    def update_with_transcript(self, role: str, text: str) -> bool:
        """检查 NPC 转写是否匹配当前回合的 completion_signals。

        Args:
            role: "mediator" / "consumer" / "operator"
            text: 转写文本

        Returns:
            是否匹配并完成当前回合
        """
        current = self._get_current_config()
        for signal in current.completion_signals:
            if signal in text:
                logger.info(f"RoundTracker: matched signal '{signal}' in round {self.current_round}")
                self.advance()
                return True
        return False

    def get_current_rules(self) -> list[EvaluatorRule]:
        """获取当前回合的评委规则"""
        return self._get_current_config().evaluator_rules

    def _get_current_config(self) -> RoundConfig:
        return self._rounds[self._index_of(self.current_round)]

    def _index_of(self, round_id: int) -> int:
        for i, r in enumerate(self._rounds):
            if r.id == round_id:
                return i
        return 0  # 找不到时返回第一回合