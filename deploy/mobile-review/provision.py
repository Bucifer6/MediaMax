"""Provision and verify a Vibe review instance via its loopback API."""
import json
import os
from pathlib import Path
import secrets
import sys
import time
from urllib.request import Request, urlopen

API = "http://127.0.0.1:18484/api/v1"
STATE = Path.home() / ".local/state/vibe-mobile-review"
ACCOUNTS = ("review-owner", "iphone-review", "android-review")


def request(path, body=None, token=None, method=None):
    headers = {"Content-Type": "application/json", "X-Kinora-Device-Id": "review-provisioner"}
    if token:
        headers["Authorization"] = "Bearer " + token
    data = None if body is None else json.dumps(body).encode()
    with urlopen(Request(API + path, data=data, headers=headers, method=method), timeout=15) as response:
        return json.load(response)


def credentials():
    STATE.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = STATE / "accounts.json"
    if not path.exists():
        accounts = {name: {"username": name, "password": secrets.token_urlsafe(24)} for name in ACCOUNTS}
        temporary = STATE / secrets.token_hex(16)
        with temporary.open("x") as file:
            json.dump(accounts, file)
            file.flush()
            os.fsync(file.fileno())
        try:
            os.link(temporary, path)
        except FileExistsError:
            pass
        finally:
            temporary.unlink()
    return json.loads(path.read_text())


def main():
    os.umask(0o077)
    accounts = credentials()
    owner = accounts[ACCOUNTS[0]]
    if request("/system/info")["setupRequired"]:
        admin = request("/setup", {**owner, "serverName": "Vibe Mobile Review"})["token"]
    else:
        admin = request("/auth/login", owner)["token"]
    try:
        # Nothing a store reviewer could read as a piracy tool: no Live TV or IPTV, recordings, requests
        # (Discover lists commercial titles) or support link. See docs/PUBLISHING.md, "The demo server for reviewers".
        request("/branding", {"features": {"liveTv": False, "iptvVod": False, "dvr": False, "requests": False},
                              "supportUrl": ""}, admin, method="PUT")
        libraries = {item["name"]: item for item in request("/libraries", token=admin)}
        for name, kind, path in (("Review films", "movies", "/review-media"),
                                 ("Review music", "music", "/review-music")):
            library = libraries.get(name)
            if library is None:
                library = request("/libraries", {"name": name, "type": kind,
                                  "paths": [path], "fetchMetadata": False}, admin)
            request("/libraries/" + library["id"] + "/scan", {}, admin)
        users = {user["username"] for user in request("/users", token=admin)}
        for name in ACCOUNTS[1:]:
            if name not in users:
                request("/users", {**accounts[name], "isAdmin": False, "allowDvr": False,
                                    "allowLiveTv": False}, admin)
            viewer = request("/auth/login", accounts[name])["token"]
            try:
                user = request("/auth/me", token=viewer)
                if user["username"] != name or user["isAdmin"]:
                    raise RuntimeError("Unexpected permissions for " + name)
                for attempt in range(60):
                    items = request("/items?type=movie,track&limit=100", token=viewer)["items"]
                    titles = {item["title"].casefold() for item in items}
                    required = {"vibe playback", "big buck bunny", "sintel", "carefree", "monkeys spinning monkeys"}
                    if required <= titles:
                        break
                    time.sleep(1)
                else:
                    raise RuntimeError("Incomplete evaluation catalogue for " + name)
            finally:
                request("/auth/logout", {}, viewer)
    finally:
        request("/auth/logout", {}, admin)
    print("Both viewer logins and film and music listings verified. Credentials:", STATE / "accounts.json")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        sys.exit("Provisioning failed: " + str(error))
