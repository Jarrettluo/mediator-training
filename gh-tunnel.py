#!/usr/bin/env python3
"""临时 CONNECT 代理:把 github.com:443 强制连到可用 IP,绕开被墙的那台。

用法:后台跑起来,然后 `git -c http.proxy=http://127.0.0.1:17890 push ...`。
用完直接 kill 进程即可,不改任何系统文件。
"""
import socket
import threading

# 已验证 443 可达且 TLS 证书校验通过的 GitHub IP(2026-09-30 重新探测,旧列表已部分失效)
IPS = [
    "140.82.112.3", "140.82.112.4", "140.82.113.3", "140.82.113.4",
    "140.82.116.3", "140.82.116.4", "140.82.121.3", "140.82.121.5",
    "140.82.112.5", "140.82.113.5", "140.82.114.5", "140.82.116.5",
    "20.205.243.166", "20.27.177.113", "4.208.26.197", "4.237.22.38",
]
LISTEN = ("127.0.0.1", 17890)


def relay(src, dst):
    try:
        while True:
            d = src.recv(65536)
            if not d:
                break
            dst.sendall(d)
    except OSError:
        pass
    finally:
        for s in (src, dst):
            try:
                s.close()
            except OSError:
                pass


def handle(client):
    try:
        data = b""
        while b"\r\n\r\n" not in data:
            chunk = client.recv(4096)
            if not chunk:
                return
            data += chunk
        head, _, tail = data.partition(b"\r\n\r\n")
        first = head.split(b"\r\n", 1)[0].decode("latin1")
        parts = first.split(" ")
        if len(parts) < 2:
            return
        target = parts[1]
        host, _, port = target.rpartition(":")
        port = int(port or "443")

        upstream = None
        for ip in IPS:
            try:
                upstream = socket.create_connection((ip, port), timeout=4)
                break
            except OSError:
                continue
        if upstream is None:
            client.sendall(b"HTTP/1.1 502 Bad Gateway\r\n\r\n")
            client.close()
            return

        if parts[0].upper() == "CONNECT":
            client.sendall(b"HTTP/1.1 200 Connection Established\r\n\r\n")
            if tail:
                upstream.sendall(tail)
        else:
            upstream.sendall(data)

        threading.Thread(target=relay, args=(client, upstream), daemon=True).start()
        threading.Thread(target=relay, args=(upstream, client), daemon=True).start()
    except OSError:
        try:
            client.close()
        except OSError:
            pass


def main():
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(LISTEN)
    srv.listen(50)
    print(f"gh-tunnel listening {LISTEN} -> {IPS}", flush=True)
    while True:
        c, _ = srv.accept()
        threading.Thread(target=handle, args=(c,), daemon=True).start()


if __name__ == "__main__":
    main()