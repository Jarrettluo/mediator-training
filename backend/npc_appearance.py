"""NPC 的「性别 → 音色 / 头像」固定对应表。

为什么要有这张表：剧本里只写「性别」，音色和头像就该自动定下来 ——
否则每加一个剧本都要手挑音色，很容易配出「男角色 + 女声」这种穿帮
（case_minor_phone 的陆某原来就是 longanlingxin 女声）。

约定：
- gender 只认 male / female（也接受中文「男」「女」，LLM 解析输出常是中文）。
- 显式写了 voice / avatar 就尊重显式值（剧本可以点菜），没写才用这里的默认。
- 同性别两方必须是不同音色，否则听不出是谁在说 —— 见 DEFAULT_VOICE。

用的音色（qwen-audio 3.0 realtime 可用，实测基频）：
  许南川 xunanchuan_v3.1  男 110~160Hz 低沉，男当事人默认
  龙安鲁风 longanlufeng   男 214Hz 明亮，男经营者默认
  龙安灵心 longanlingxin  女 328Hz 知心温暖，女当事人默认
  龙安风悦 longanfengyue 女 282Hz 自然亲切，女经营者默认
"""

from typing import Optional

GENDERS = ("male", "female")

# 中文/别名 → 规范值
_GENDER_ALIASES = {
    "male": "male", "m": "male", "man": "male", "男": "male", "男性": "male",
    "female": "female", "f": "female", "woman": "female", "女": "female", "女性": "female",
}

GENDER_LABELS = {"male": "男", "female": "女"}

# (gender, npc_id) → 默认音色。同性别两方必须不同，否则分不出谁在说。
DEFAULT_VOICE = {
    ("male", "consumer"): "xunanchuan_v3.1",
    ("male", "operator"): "longanlufeng",
    ("female", "consumer"): "longanlingxin",
    ("female", "operator"): "longanfengyue",
}

# (gender, npc_id) → 默认头像。
# 注意：女经营者目前只能复用消费者那张（素材只有一张女性头像），
# 等补一张 female operator 的图后改这里即可。
DEFAULT_AVATAR = {
    ("male", "consumer"): "assets/avatars/consumer_lu.jpg",
    ("male", "operator"): "assets/avatars/operator_chen.jpg",
    ("female", "consumer"): "assets/avatars/consumer_wang.jpg",
    ("female", "operator"): "assets/avatars/consumer_wang.jpg",
}


def normalize_gender(value: Optional[str]) -> Optional[str]:
    """把各种写法归一成 male / female；认不出返回 None。"""
    if not value:
        return None
    return _GENDER_ALIASES.get(str(value).strip().lower()) or _GENDER_ALIASES.get(str(value).strip())


def resolve_appearance(
    gender: Optional[str],
    npc_id: str,
    voice: Optional[str] = None,
    avatar: Optional[str] = None,
) -> tuple[Optional[str], Optional[str]]:
    """按性别补全音色与头像（显式值优先）。返回 (voice, avatar)。"""
    g = normalize_gender(gender)
    if not g:
        return voice, avatar
    v = voice or DEFAULT_VOICE.get((g, npc_id))
    a = avatar or DEFAULT_AVATAR.get((g, npc_id))
    return v, a
