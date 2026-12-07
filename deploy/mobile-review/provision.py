"""Provision and verify a Vibe review instance via its loopback API."""
import json
import os
from pathlib import Path
import secrets
import sys
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

API = "http://127.0.0.1:18484/api/v1"
STATE = Path.home() / ".local/state/vibe-mobile-review"
ACCOUNTS = ("review-owner", "iphone-review", "android-review")
LIBRARIES = (("Films", "movies", "/review-media", "Review films"),
             ("Music", "music", "/review-music", "Review music"))
# Viewer accounts: no admin rights, Live TV, recordings or problem reports. Applied on every run.
VIEWER = {"isAdmin": False, "allowDvr": False, "allowLiveTv": False, "requestPermissions": {"reportIssues": False}}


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
        # The review server is a plain home library: Live TV, IPTV films, recordings, requests and the server's
        # support link are off, and Home doesn't open with the "listen more to unlock" Made for you explainer.
        branding = request("/branding", token=admin)
        rows = [{**row, "enabled": False} if row.get("type") == "madeforyou" else row for row in branding.get("homeRows", [])]
        request("/branding", {"features": {"liveTv": False, "iptvVod": False, "dvr": False, "requests": False},
                              "supportUrl": "", "homeRows": rows}, admin, method="PUT")
        libraries = {item["name"]: item for item in request("/libraries", token=admin)}
        for name, kind, path, old_name in LIBRARIES:
            library = libraries.get(name) or libraries.get(old_name)
            if library is None:
                library = request("/libraries", {"name": name, "type": kind,
                                  "paths": [path], "fetchMetadata": False}, admin)
            elif library["name"] != name:
                request("/libraries/" + library["id"], {"name": name}, admin, method="PATCH")
            # Picks up the posters and NFO files library.mjs writes next to the films.
            request("/libraries/" + library["id"] + "/scan", {"refreshMetadata": True}, admin)
        users = {user["username"]: user for user in request("/users", token=admin)}
        for name in ACCOUNTS[1:]:
            user = users.get(name) or request("/users", {**accounts[name], **VIEWER}, admin)
            # Reviewers can delete the account, change its password or turn on two-factor sign-in, which would lock
            # out the next reviewer: missing accounts are created again above, and the rest is repaired here.
            request("/users/" + user["id"], {**VIEWER, "disabled": False}, admin, method="PATCH")
            try:
                viewer = request("/auth/login", accounts[name])["token"]
            except HTTPError:
                request("/users/" + user["id"] + "/2fa", {}, admin, method="DELETE")
                request("/users/" + user["id"], {"password": accounts[name]["password"]}, admin, method="PATCH")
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
