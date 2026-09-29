"""生成管理员密码的 PBKDF2 散列，输出可直接贴进 backend/.env 的 ADMIN_PASSWORD_HASH。

用法: python scripts/gen_password_hash.py 明文密码
"""
import base64
import hashlib
import secrets
import sys

PBKDF2_ITERATIONS = 120_000


def hash_password(plaintext: str, *, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", plaintext.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    s = base64.urlsafe_b64encode(salt).decode().rstrip("=")
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${s}${dk.hex()}"


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("用法: python scripts/gen_password_hash.py <明文密码>", file=sys.stderr)
        sys.exit(1)
    print(hash_password(sys.argv[1]))