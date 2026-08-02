"""生成 HTTPS 自签名证书,供手机/局域网 getUserMedia 使用。

用法:
    python scripts/gen_https_cert.py             # 使用当前检测到的 LAN IP
    python scripts/gen_https_cert.py --ip X.Y.Z.W   # 指定额外 IP
"""
from __future__ import annotations

import argparse
import ipaddress
import socket
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

CERT_DIR = Path(__file__).resolve().parent.parent / "backend" / "certs"
CERT_FILE = CERT_DIR / "server.crt"
KEY_FILE = CERT_DIR / "server.key"


def collect_sans(extra_ips: list[str] | None = None) -> tuple[list[str], list[str]]:
    """返回 (dns_names, ip_addresses) 用于 SAN 扩展。"""
    dns_names = {"localhost"}
    ip_addrs: set[str] = {"127.0.0.1", "0.0.0.0"}

    try:
        hostname = socket.gethostname()
        dns_names.add(hostname)
        addrinfo = socket.gethostbyname_ex(hostname)
        for ip in addrinfo[2]:
            try:
                ipaddress.ip_address(ip)
                ip_addrs.add(ip)
            except ValueError:
                pass
    except socket.gaierror:
        pass

    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("223.5.5.5", 80))
        ip_addrs.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass

    if extra_ips:
        for ip in extra_ips:
            try:
                ipaddress.ip_address(ip)
                ip_addrs.add(ip)
            except ValueError:
                print(f"  skip invalid IP: {ip}", file=sys.stderr)

    return sorted(dns_names), sorted(ip_addrs)


def build_openssl_conf(dns_names: list[str], ip_addrs: list[str]) -> str:
    san_entries = []
    for d in dns_names:
        san_entries.append(f"DNS:{d}")
    for ip in ip_addrs:
        san_entries.append(f"IP:{ip}")
    san_line = ",".join(san_entries)
    return f"""[req]
default_bits       = 2048
prompt             = no
default_md         = sha256
distinguished_name = dn
x509_extensions    = v3_req

[dn]
C  = CN
O  = Mediator Training Dev
CN = Mediator Training Local Dev

[v3_req]
subjectAltName = {san_line}
basicConstraints = CA:FALSE
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
"""


def generate(extra_ips: list[str] | None = None, force: bool = False) -> tuple[Path, Path]:
    CERT_DIR.mkdir(parents=True, exist_ok=True)
    if not force and CERT_FILE.exists() and KEY_FILE.exists():
        print(f"  cert exists at {CERT_DIR}, use --force to regenerate")
        return CERT_FILE, KEY_FILE

    dns_names, ip_addrs = collect_sans(extra_ips)
    print(f"  SAN DNS: {dns_names}")
    print(f"  SAN IPs: {ip_addrs}")

    conf_path = CERT_DIR / "openssl.cnf"
    conf_path.write_text(build_openssl_conf(dns_names, ip_addrs), encoding="utf-8")

    cmd = [
        "openssl", "req", "-x509", "-nodes",
        "-newkey", "rsa:2048",
        "-keyout", str(KEY_FILE),
        "-out", str(CERT_FILE),
        "-days", "365",
        "-config", str(conf_path),
    ]
    print(f"  running: {' '.join(cmd)}")
    result = subprocess.run(cmd, check=False, capture_output=True, text=True)
    if result.returncode != 0:
        print(result.stdout)
        print(result.stderr, file=sys.stderr)
        raise SystemExit(f"openssl failed (code {result.returncode})")

    conf_path.unlink(missing_ok=True)
    expires = datetime.now(timezone.utc) + timedelta(days=365)
    print(f"  cert: {CERT_FILE}")
    print(f"  key:  {KEY_FILE}")
    print(f"  valid until: {expires:%Y-%m-%d}")
    return CERT_FILE, KEY_FILE


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate self-signed HTTPS cert for LAN dev")
    parser.add_argument("--ip", action="append", help="额外包含的 IP,可重复")
    parser.add_argument("--force", action="store_true", help="覆盖已有证书")
    args = parser.parse_args()
    generate(args.ip, args.force)


if __name__ == "__main__":
    main()