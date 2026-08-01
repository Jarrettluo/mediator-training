"""剧本加载器 - 从 scripts/<case_id>/ 加载并校验剧本"""
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

# 项目根 = backend/ 的父目录
PROJECT_ROOT = Path(__file__).parent.parent
SCRIPTS_DIR = PROJECT_ROOT / "scripts"


class CaseLoadError(Exception):
    """剧本加载错误"""
    pass


@dataclass
class EvaluatorRule:
    """评委规则"""
    id: str
    trigger: str
    condition: str
    severity: str
    message: str


@dataclass
class NpcConfig:
    """单个 NPC 配置"""
    npc_id: str
    name: str
    display_name: Optional[str]
    role_label: str
    voice: Optional[str]
    avatar: Optional[str]
    system_prompt: str
    turn_detection: str = "server_vad"
    always_silent: bool = False
    initial_demand: Optional[str] = None
    bottom_line: Optional[str] = None
    non_negotiables: list[str] = field(default_factory=list)


@dataclass
class RoundConfig:
    """单个回合配置"""
    id: int
    title: str
    mediator_goal: str = ""
    expected_actions: list[str] = field(default_factory=list)
    completion_signals: list[str] = field(default_factory=list)
    evaluator_rules: list[EvaluatorRule] = field(default_factory=list)


@dataclass
class CaseConfig:
    """完整剧本配置"""
    case_id: str
    title: str
    summary: str
    difficulty: str
    difficulty_label: str
    estimated_minutes: int
    tags: list[str]
    npcs: dict[str, NpcConfig]  # npc_id -> NpcConfig
    rounds: list[RoundConfig]


REQUIRED_NPCS = ["consumer", "operator", "evaluator"]


class CaseLoader:
    """剧本加载器"""

    def __init__(self, scripts_dir: Optional[Path] = None):
        """初始化

        Args:
            scripts_dir: 脚本根目录,默认用全局 SCRIPTS_DIR
        """
        self.scripts_dir = scripts_dir or SCRIPTS_DIR

    def load(self, case_id: str) -> CaseConfig:
        """加载指定剧本

        Args:
            case_id: 剧本 ID(对应 scripts/<case_id>/ 目录)

        Returns:
            CaseConfig 实例

        Raises:
            CaseLoadError: 加载失败
        """
        case_dir = self.scripts_dir / case_id
        if not case_dir.is_dir():
            raise CaseLoadError(f"Case directory not found: {case_dir}")

        # 加载 case.json
        case_json_path = case_dir / "case.json"
        if not case_json_path.exists():
            raise CaseLoadError(f"case.json missing in {case_dir}")
        case_data = json.loads(case_json_path.read_text(encoding="utf-8"))

        # 加载 NPC
        npcs_dir = case_dir / "npcs"
        npcs: dict[str, NpcConfig] = {}
        for npc_id in REQUIRED_NPCS:
            npc_path = npcs_dir / f"{npc_id}.json"
            if not npc_path.exists():
                raise CaseLoadError(f"Missing NPC: {npc_id} (expected at {npc_path})")
            data = json.loads(npc_path.read_text(encoding="utf-8"))
            npcs[npc_id] = NpcConfig(
                npc_id=data["npc_id"],
                name=data["name"],
                display_name=data.get("display_name"),
                role_label=data["role_label"],
                voice=data.get("voice"),
                avatar=data.get("avatar"),
                system_prompt=data["system_prompt"],
                turn_detection=data.get("turn_detection", "server_vad"),
                always_silent=data.get("always_silent", False),
                initial_demand=data.get("initial_demand"),
                bottom_line=data.get("bottom_line"),
                non_negotiables=data.get("non_negotiables", []),
            )

        # 加载 rounds.json
        rounds_path = case_dir / "rounds.json"
        rounds: list[RoundConfig] = []
        if rounds_path.exists():
            rounds_data = json.loads(rounds_path.read_text(encoding="utf-8"))
            for r in rounds_data.get("rounds", []):
                rules = [
                    EvaluatorRule(
                        id=rule["id"],
                        trigger=rule["trigger"],
                        condition=rule["condition"],
                        severity=rule["severity"],
                        message=rule["message"],
                    )
                    for rule in r.get("evaluator_rules", [])
                ]
                rounds.append(RoundConfig(
                    id=r["id"],
                    title=r["title"],
                    mediator_goal=r.get("mediator_goal", ""),
                    expected_actions=r.get("expected_actions", []),
                    completion_signals=r.get("completion_signals", []),
                    evaluator_rules=rules,
                ))

        return CaseConfig(
            case_id=case_data["case_id"],
            title=case_data["title"],
            summary=case_data["summary"],
            difficulty=case_data["difficulty"],
            difficulty_label=case_data["difficulty_label"],
            estimated_minutes=case_data["estimated_minutes"],
            tags=case_data.get("tags", []),
            npcs=npcs,
            rounds=rounds,
        )

    def list_all(self) -> list[CaseConfig]:
        """列出所有可用剧本

        Returns:
            CaseConfig 列表
        """
        if not self.scripts_dir.is_dir():
            return []
        results = []
        for entry in sorted(self.scripts_dir.iterdir()):
            if not entry.is_dir():
                continue
            if not (entry / "case.json").exists():
                continue
            try:
                results.append(self.load(entry.name))
            except CaseLoadError:
                # 跳过无效剧本,不抛错
                continue
        return results