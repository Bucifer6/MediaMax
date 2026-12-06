# Defaults: poll network shares, Original streaming quality for new users

## Why
On a Windows server with libraries on `\\NAS\...` shares, native file-change watching kept starting library scans in
the evening, which blocked the server for 10–30 s. Players on Auto quality read the stall as a slow connection and
dropped to 360p, so films stuttered (live TV, which isn't transcoded this way, was fine). Switching the server to
polling and the viewer to a fixed 1080p · 10 Mbps fixed it (2026-12-06).

## What changes
1. **Detect new files** gets a new choice, **Automatic** (the new default): library folders on local disks use native
   change notifications, folders on network shares (UNC `\\server\share` / `//server/share` paths, or Linux network
   mounts such as cifs/nfs) are polled every *Poll every (minutes)*. Native / Poll / Off stay as they are.
   Servers that saved a choice keep it; servers that never saved the Storage page move from Native to Automatic,
   which only changes anything for folders on network shares.
2. **New users and profiles** start with Streaming quality **Original** instead of Auto (no bandwidth guessing; away
   from home the admin's remote limit still applies; a fixed 10 Mbps was rejected because it also caps viewing at home). Existing users keep
   whatever they have (their stored preferences are not touched).

## Checks
- A fresh install's Storage page shows Detect new files = Automatic, with the poll interval editable.
- With Automatic, a library on `\\nas\movies` is listed as "Polling"; a library on a local folder shows its folder count.
- Saving an unknown watch mode falls back to Automatic.
- A user or profile created after the change has Streaming quality Original; an existing user on Auto stays on Auto.

## Out of scope
Changing the poll interval default (360 min), the server's default transcode bitrate, or Auto quality's own logic.
