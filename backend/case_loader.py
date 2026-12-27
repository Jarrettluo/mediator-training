"""剧本加载器 - 运行时从数据库加载案例,启动时从 scripts/ 导入种子。

数据流:
- 种子:scripts/<case_id>/case.json + npcs/{consumer,operator}.json → db(cases + case_npcs)
- 运行时:CaseLoader.load / list_all 从 db 读,组装成 CaseConfig(供会话装配消费)。
"""
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

from backend.db import get_case_from_db, list_cases_from_db, upsert_case
from backend.npc_appearance import normalize_gender, resolve_appearance

# 项目根 = backend/ 的父目录
PROJECT_ROOT = Path(__file__).parent.parent
SCRIPTS_DIR = PROJECT_ROOT / "scripts"


class CaseLoadError(Exception):
    """剧本加载错误"""
    pass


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
    # 性别：male / female。音色与头像按它取默认（见 backend/npc_appearance.py）
    gender: Optional[str] = None
    turn_detection: str = "server_vad"
    initial_demand: Optional[str] = None
    bottom_line: Optional[str] = None
    non_negotiables: list[str] = field(default_factory=list)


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


REQUIRED_NPCS = ["consumer", "operator"]

# 让步阶梯四段标记(NPC system_prompt 必须写全,驱动其逐步让步行为)
CONCESSION_MARKERS = ["【立场】", "【让步阶梯", "【硬底线】", "【不许做的事】"]


def assert_concession_ladder(system_prompt: str) -> None:
    """校验 system_prompt 是否含四段让步阶梯标记,缺失抛 CaseLoadError。"""
    missing = [m for m in CONCESSION_MARKERS if m not in system_prompt]
    if missing:
        raise CaseLoadError(f"system_prompt 缺少让步阶梯段落: {missing}")


# difficulty 与中文标签互查(前端 difficulty class 依赖合法值,入库时归一化兜底)
DIFFICULTY_LABELS = {"beginner": "初级", "intermediate": "中级", "advanced": "高级"}
DIFFICULTY_BY_LABEL = {v: k for k, v in DIFFICULTY_LABELS.items()}


def normalize_difficulty(difficulty: str, label: str) -> tuple[str, str]:
    """把难度归一化到 beginner/intermediate/advanced + 对应中文标签。"""
    if difficulty in DIFFICULTY_LABELS:
        return difficulty, DIFFICULTY_LABELS[difficulty]
    if label in DIFFICULTY_BY_LABEL:
        return DIFFICULTY_BY_LABEL[label], label
    return "intermediate", "中级"


class CaseLoader:
    """剧本加载器 - DB 为主,磁盘仅用于种子导入。"""

    def __init__(self, scripts_dir: Optional[Path] = None):
        self.scripts_dir = scripts_dir or SCRIPTS_DIR

    # ---------- 磁盘读取(仅 seed 用) ----------

    def load_from_dir(self, case_id: str) -> CaseConfig:
        """从 scripts/<case_id>/ 读取磁盘剧本。"""
        case_dir = self.scripts_dir / case_id
        if not case_dir.is_dir():
            raise CaseLoadError(f"Case directory not found: {case_dir}")

        case_json_path = case_dir / "case.json"
        if not case_json_path.exists():
            raise CaseLoadError(f"case.json missing in {case_dir}")
        case_data = json.loads(case_json_path.read_text(encoding="utf-8"))

        npcs_dir = case_dir / "npcs"
        npcs: dict[str, NpcConfig] = {}
        for npc_id in REQUIRED_NPCS:
            npc_path = npcs_dir / f"{npc_id}.json"
            if not npc_path.exists():
                raise CaseLoadError(f"Missing NPC: {npc_id} (expected at {npc_path})")
            data = json.loads(npc_path.read_text(encoding="utf-8"))
            npcs[npc_id] = self._npc_from_dict(data)

        return CaseConfig(
            case_id=case_data["case_id"],
            title=case_data["title"],
            summary=case_data["summary"],
            difficulty=case_data["difficulty"],
            difficulty_label=case_data["difficulty_label"],
            estimated_minutes=case_data["estimated_minutes"],
            tags=case_data.get("tags", []),
            npcs=npcs,
        )

    # ---------- DB 读取(运行时主路径) ----------

    def load(self, case_id: str) -> CaseConfig:
        """从数据库加载指定剧本。"""
        row = get_case_from_db(case_id)
        if not row:
            raise CaseLoadError(f"Case not found: {case_id}")
        return self._config_from_db_row(row)

    def list_all(self) -> list[CaseConfig]:
        """列出所有可用剧本(种子 + 上传)。"""
        return [self._config_from_db_row(row) for row in list_cases_from_db()]

    # ---------- 组装 helpers ----------

    @staticmethod
    def _npc_from_dict(data: dict) -> NpcConfig:
        gender = normalize_gender(data.get("gender"))
        # 性别在、音色/头像没写 → 用性别对应的默认值（剧本里写死的优先）
        voice, avatar = resolve_appearance(
            gender, data["npc_id"], data.get("voice"), data.get("avatar")
        )
        return NpcConfig(
            npc_id=data["npc_id"],
            name=data["name"],
            display_name=data.get("display_name"),
            role_label=data["role_label"],
            voice=voice,
            avatar=avatar,
            gender=gender,
            system_prompt=data["system_prompt"],
            turn_detection=data.get("turn_detection", "server_vad"),
            initial_demand=data.get("initial_demand"),
            bottom_line=data.get("bottom_line"),
            non_negotiables=data.get("non_negotiables", []),
        )

    @staticmethod
    def _config_from_db_row(row: dict) -> CaseConfig:
        npcs = {n["npc_id"]: CaseLoader._npc_from_dict(n) for n in row["npcs"]}
        return CaseConfig(
            case_id=row["case_id"],
            title=row["title"],
            summary=row["summary"],
            difficulty=row["difficulty"],
            difficulty_label=row["difficulty_label"],
            estimated_minutes=row["estimated_minutes"],
            tags=row["tags"],
            npcs=npcs,
        )

    @staticmethod
    def _npc_to_payload(npc: NpcConfig) -> dict:
        return {
            "npc_id": npc.npc_id,
            "name": npc.name,
            "display_name": npc.display_name,
            "role_label": npc.role_label,
            "voice": npc.voice,
            "avatar": npc.avatar,
            "gender": npc.gender,
            "system_prompt": npc.system_prompt,
            "turn_detection": npc.turn_detection,
            "initial_demand": npc.initial_demand,
            "bottom_line": npc.bottom_line,
            "non_negotiables": npc.non_negotiables,
        }

    def upsert_config(self, case: CaseConfig, source: str, uploaded_by: Optional[str] = None) -> None:
        """把 CaseConfig 写入 DB(幂等覆盖 + 先删旧 NPC)。uploaded_by 为上传人(seed 时为 None)。"""
        npcs = [self._npc_to_payload(n) for n in case.npcs.values()]
        upsert_case(
            case_id=case.case_id,
            title=case.title,
            summary=case.summary,
            difficulty=case.difficulty,
            difficulty_label=case.difficulty_label,
            estimated_minutes=case.estimated_minutes,
            tags=case.tags,
            source=source,
            npcs=npcs,
            uploaded_by=uploaded_by,
        )

    # ---------- 种子导入 ----------

    def seed_from_scripts(self) -> int:
        """扫描 scripts/ 下所有磁盘剧本,upsert 进 DB(source='seed')。返回导入数量。

        种子是仓库里的核心数据,坏一个就 fail-fast(抛 CaseLoadError),不静默跳过。
        """
        if not self.scripts_dir.is_dir():
            return 0
        count = 0
        for entry in sorted(self.scripts_dir.iterdir()):
            if not entry.is_dir() or not (entry / "case.json").exists():
                continue
            case = self.load_from_dir(entry.name)
            for npc in case.npcs.values():
                assert_concession_ladder(npc.system_prompt)
            self.upsert_config(case, source="seed")
            count += 1
        return count


def case_config_from_payload(payload: dict) -> CaseConfig:
    """把「上传/编辑后」的案例 dict 组装成 CaseConfig(严格校验后入库用)。

    与 load_from_dir 不同,这里输入是不可信的客户端 JSON,字段缺漏/类型错误
    一律转成 CaseLoadError(调用方转 422),不抛 KeyError/ValueError。
    """
    npcs_data = payload.get("npcs")
    if not isinstance(npcs_data, list) or len(npcs_data) != len(REQUIRED_NPCS):
        raise CaseLoadError("npcs 必须恰好包含 consumer 与 operator 两个对象")

    npcs: dict[str, NpcConfig] = {}
    for n in npcs_data:
        if not isinstance(n, dict):
            raise CaseLoadError("npc 必须是对象")
        npc_id = n.get("npc_id")
        if npc_id not in REQUIRED_NPCS:
            raise CaseLoadError(f"npc_id 必须为 consumer/operator，得到 {npc_id!r}")
        if npc_id in npcs:
            raise CaseLoadError(f"npc_id 重复：{npc_id}")
        missing = [k for k in ("name", "role_label", "system_prompt") if not (n.get(k) or "").strip()]
        if missing:
            raise CaseLoadError(f"npc[{npc_id}] 缺少字段：{missing}")
        npcs[npc_id] = CaseLoader._npc_from_dict(n)
        npcs[npc_id].turn_detection = "server_vad"  # 上传强制,不信任客户端

    for npc_id in REQUIRED_NPCS:
        if npc_id not in npcs:
            raise CaseLoadError(f"缺少 NPC：{npc_id}")
        assert_concession_ladder(npcs[npc_id].system_prompt)

    difficulty, difficulty_label = normalize_difficulty(
        payload.get("difficulty") or "", payload.get("difficulty_label") or ""
    )
    try:
        estimated_minutes = int(payload.get("estimated_minutes") or 15)
    except (TypeError, ValueError):
        estimated_minutes = 15

    return CaseConfig(
        case_id=payload.get("case_id") or "",
        title=(payload.get("title") or "未命名案例").strip(),
        summary=(payload.get("summary") or "").strip(),
        difficulty=difficulty,
        difficulty_label=difficulty_label,
        estimated_minutes=estimated_minutes,
        tags=payload.get("tags") or [],
        npcs=npcs,
    )