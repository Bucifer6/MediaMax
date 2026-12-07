"""Check public certificates, viewer access and byte-range delivery for each media type."""
from http.client import HTTPSConnection
from pathlib import Path
from urllib.parse import quote
import json

HOST = "test.vibems.uk"


def call(path, token=None, body=None, byte_range=False):
    headers = {"X-Kinora-Device-Id": "vibe-public-review-check"}
    if token:
        headers["Authorization"] = "Bearer " + token
    if body is not None:
        headers["Content-Type"] = "application/json"
    if byte_range:
        headers["Range"] = "bytes=1024-2047"
    conn = HTTPSConnection(HOST, timeout=20)
    try:
        conn.request("POST" if body is not None else "GET", "/api/v1" + path,
                     None if body is None else json.dumps(body), headers)
        response = conn.getresponse()
        if byte_range:
            if (response.status != 206 or
                    not (response.getheader("Content-Range") or "").startswith("bytes 1024-2047/") or
                    len(response.read(1025)) != 1024):
                raise RuntimeError("Playback byte range failed")
            return
        if response.status != 200 and response.status != 201:
            raise RuntimeError(f"{path}: HTTP {response.status}")
        return json.load(response)
    finally:
        conn.close()


def main():
    credentials = json.loads((Path.home() / ".local/state/vibe-mobile-review/accounts.json").read_text())
    for username in ("iphone-review", "android-review"):
        token = call("/auth/login", body=credentials[username])["token"]
        try:
            viewer = call("/auth/me", token)
            if viewer["username"] != username or viewer["isAdmin"]:
                raise RuntimeError("Unexpected viewer identity")
            items = call("/items?type=movie,track&limit=100", token)["items"]
            for title in ("Big Buck Bunny", "Carefree"):
                item = next(item for item in items if item["title"].casefold() == title.casefold())
                detail = call("/items/" + quote(item["id"], safe=""), token)
                media_id = detail["media"][0]["id"]
                call("/stream/direct/" + quote(media_id, safe=""), token, byte_range=True)
            print(username, "verified over HTTPS for film and music")
        finally:
            call("/auth/logout", token, {})


if __name__ == "__main__":
    main()
