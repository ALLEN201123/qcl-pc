# -*- coding: utf-8 -*-
"""发布 qcl-pc v1.1.4：建 Release + 上传安装包（用 curl + git credential，避免中文编码问题）。"""
import base64
import hashlib
import json
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = "ALLEN201123/qcl-pc"
TAG = "v1.1.4"
VERSION = "1.1.4"
ASSET = os.path.join(ROOT, "dist", f"QCL-安装程序-{VERSION}.exe")
ASSET_NAME = f"QCL-Setup-{VERSION}.exe"
NOTES = os.path.join(ROOT, "build", f"RELEASE_NOTES_{VERSION}.md")
TITLE = "QCL 电脑版 1.1.4 · 修 ModLoader 安装失败（ZIP 本地头损坏）"


def curl_bin():
    return r"C:\Windows\System32\curl.exe"


def main():
    if not os.path.exists(ASSET):
        raise RuntimeError("找不到安装包: " + ASSET)
    if not os.path.exists(NOTES):
        raise RuntimeError("找不到 Release 说明: " + NOTES)
    blob_size = os.path.getsize(ASSET)
    h = hashlib.sha256()
    with open(ASSET, "rb") as f:
        for chunk in iter(lambda: f.read(8 * 1024 * 1024), b""):
            h.update(chunk)
    sha = h.hexdigest().upper()
    notes = open(NOTES, encoding="utf-8").read()
    print("安装包:", blob_size, "字节  SHA256:", sha)
    print("说明:", len(notes.encode("utf-8")), "字节", flush=True)

    cred = subprocess.run(["git", "credential", "fill"], input="protocol=https\nhost=github.com\n\n", capture_output=True, text=True)
    auth = None
    for line in cred.stdout.splitlines():
        if line.startswith("password="):
            auth = base64.b64encode(("x-access-token:" + line.split("=", 1)[1]).encode()).decode()
    if not auth:
        raise RuntimeError("拿不到 GitHub 凭据")
    tmp = tempfile.mkdtemp(prefix="qcl-release-")
    hdr = os.path.join(tmp, "curl-headers.txt")
    with open(hdr, "w", encoding="utf-8", newline="\n") as f:
        f.write(f'header = "Authorization: Basic {auth}"\n')
        f.write('header = "Accept: application/vnd.github+json"\n')
        f.write('header = "X-GitHub-Api-Version: 2022-11-28"\n')
        f.write('header = "User-Agent: QCL-Release/1.1.4"\n')
    base = ["--ssl-no-revoke", "--max-time", "120", "-sS", "-K", hdr]

    def api(method, url, data=None, ctype="application/json; charset=utf-8"):
        cmd = [curl_bin(), "-X", method, "-w", "\n%{http_code}"] + base + [url]
        if data is not None:
            p = os.path.join(tmp, "body.bin")
            open(p, "wb").write(data)
            cmd += ["-H", "Content-Type: " + ctype, "--data-binary", "@" + p]
        r = subprocess.run(cmd, capture_output=True)
        out = r.stdout
        idx = out.rfind(b"\n")
        code = int(out[idx + 1:].decode().strip() or 0)
        return code, out[:idx]

    # 1) 是否已存在 tag
    code, body = api("GET", f"https://api.github.com/repos/{REPO}/releases/tags/{TAG}")
    if code == 200:
        rel = json.loads(body)
        print("已存在 release id=", rel["id"], flush=True)
    elif code == 404:
        payload = json.dumps({"tag_name": TAG, "target_commitish": "main", "name": TITLE, "body": notes, "draft": False, "prerelease": False}, ensure_ascii=False).encode("utf-8")
        code, body = api("POST", f"https://api.github.com/repos/{REPO}/releases", payload)
        if code != 201:
            print(body[:500].decode("utf-8", "ignore")); raise RuntimeError(f"创建 release HTTP {code}")
        rel = json.loads(body)
        print("创建 release HTTP", code, "id=", rel["id"], rel["html_url"], flush=True)
    else:
        print(body[:300].decode("utf-8", "ignore")); raise RuntimeError(f"查询 release HTTP {code}")

    rid = rel["id"]
    # 2) 清理同名旧资产（本次不应有，但幂等处理）
    for a in (rel.get("assets") or []):
        if a["name"] == ASSET_NAME:
            c2, _ = api("DELETE", f"https://api.github.com/repos/{REPO}/releases/assets/{a['id']}")
            print("删除旧资产", a["id"], c2, flush=True)
    # 3) 上传
    url = f"https://uploads.github.com/repos/{REPO}/releases/{rid}/assets?name={ASSET_NAME}"
    cmd = [curl_bin(), "-X", "POST", "--ssl-no-revoke", "--max-time", "1800", "-sS", "-K", hdr, "-H", "Content-Type: application/octet-stream", "--data-binary", "@" + ASSET, "-w", "\n%{http_code}", url]
    r = subprocess.run(cmd, capture_output=True)
    out = r.stdout; idx = out.rfind(b"\n"); code = int(out[idx + 1:].decode().strip() or 0)
    body = out[:idx]
    print("上传 HTTP", code, flush=True)
    if code != 201:
        print(body[:500].decode("utf-8", "ignore")); raise RuntimeError("上传失败")
    up = json.loads(body)
    print("asset id=", up["id"], "size=", up["size"], "name=", up["name"], "state=", up.get("state"), flush=True)

    # 4) 正文补校验行
    note = f"\n\n---\n**校验**：`SHA256 {sha}`（本地文件名 `QCL-安装程序-{VERSION}.exe`，与附件 `{ASSET_NAME}` 为同一文件；GitHub 会过滤资产名中的中文，故附件用 ASCII 名）。\n"
    newbody = notes.rstrip() + note
    code, body = api("PATCH", f"https://api.github.com/repos/{REPO}/releases/{rid}", json.dumps({"body": newbody}, ensure_ascii=False).encode("utf-8"))
    print("更新正文 HTTP", code, flush=True)

    # 5) 发布后回读
    code, body = api("GET", f"https://api.github.com/repos/{REPO}/releases/tags/{TAG}")
    f = json.loads(body)
    print("===== Release =====")
    print("tag:", f.get("tag_name"), "draft:", f.get("draft"), "prerelease:", f.get("prerelease"))
    print("name:", f.get("name"))
    print("url:", f.get("html_url"))
    ok = False
    for a in (f.get("assets") or []):
        print("asset:", a.get("name"), a.get("size"), a.get("state"), a.get("browser_download_url"))
        if a.get("name") == ASSET_NAME and a.get("size") == blob_size:
            ok = True
    print("正文含 SHA256:", sha in (f.get("body") or ""))
    print("正文含中文标题:", "1.1.3" in (f.get("body") or "") and "披风" in (f.get("body") or ""))
    print("RESULT:", "OK" if ok else "FAIL")
    print("SHA256_LOCAL:", sha)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print("FATAL:", type(e).__name__, str(e))
        sys.exit(1)
