"""性别 → 音色/头像 的默认对应表（backend/npc_appearance.py）。"""
from backend.npc_appearance import (
    DEFAULT_AVATAR,
    DEFAULT_VOICE,
    normalize_gender,
    resolve_appearance,
)


def test_normalize_gender_accepts_en_and_zh():
    assert normalize_gender("male") == "male"
    assert normalize_gender("Female") == "female"
    assert normalize_gender("男") == "male"
    assert normalize_gender("女性") == "female"
    assert normalize_gender("") is None
    assert normalize_gender(None) is None
    assert normalize_gender("other") is None


def test_resolve_appearance_falls_back_to_gender_defaults():
    assert resolve_appearance("male", "consumer") == (
        DEFAULT_VOICE[("male", "consumer")],
        DEFAULT_AVATAR[("male", "consumer")],
    )
    assert resolve_appearance("female", "operator") == (
        DEFAULT_VOICE[("female", "operator")],
        DEFAULT_AVATAR[("female", "operator")],
    )


def test_explicit_voice_and_avatar_win():
    voice, avatar = resolve_appearance(
        "male", "consumer", voice="custom_voice", avatar="assets/avatars/x.jpg"
    )
    assert voice == "custom_voice"
    assert avatar == "assets/avatars/x.jpg"


def test_no_gender_leaves_values_untouched():
    assert resolve_appearance(None, "consumer", voice="v", avatar="a") == ("v", "a")
    assert resolve_appearance(None, "consumer") == (None, None)


def test_same_gender_two_sides_use_different_voices():
    """同性别两方必须不同音色，否则分不出谁在说。"""
    assert DEFAULT_VOICE[("male", "consumer")] != DEFAULT_VOICE[("male", "operator")]
    assert DEFAULT_VOICE[("female", "consumer")] != DEFAULT_VOICE[("female", "operator")]
