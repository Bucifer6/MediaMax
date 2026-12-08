---
title: Backups and moving to another server
summary: Back up the server on a schedule, restore a backup, and move to new hardware.
section: admin
audience: admin
keywords: backup, restore, schedule, data folder, move, migrate, new server, disaster recovery, config
related: admin-updates, admin-storage
order: 14
---

## What a backup contains

A backup is one `.tar.gz` file with a consistent copy of the database (users, watch history, settings, libraries) plus artwork, branding, avatars, subtitles and plugins. Your media, caches and recordings are **not** included.

## Making backups

**Admin → Backups**:

- **Back up now**, or set **Automatic backups**: **Back up every (days)** and **Keep the newest** (older ones are deleted).
- **Download** any backup to keep a copy elsewhere.

Backups are stored in the `backups` folder inside the data folder. Copy that folder off the machine regularly (another disk, a NAS snapshot task, cloud storage): a backup on the same disk won't help if the disk fails.

| Install | Data folder |
|---|---|
| Docker / NAS | whatever you mapped to `/config` |
| Windows | `C:\ProgramData\Vibe` |
| Linux service | `/var/lib/vibe` |

The database is `vibe.db` inside the data folder. Upgrading from an install made before the rename to Vibe moves
`C:\ProgramData\Kinora` (or `\MediaMax`) to `C:\ProgramData\Vibe` and renames `mediamax.db` to `vibe.db`
automatically; there is no need to rename or move anything by hand. Backups made before the rename restore normally.

On Windows only SYSTEM, administrators and the account {{product}} runs as can open the data folder: with the tray app,
the Windows account that ran setup; with the background service, SYSTEM or its service account. Other Windows users
of the PC can't read the database or its backups there; use **Download** to keep a copy elsewhere.

## Restoring

1. In **Admin → Backups**, choose **Restore** on a backup, or **Restore from file** to upload one.
2. Restart the server when asked. The restore is applied as it starts, and a *Before restore* backup of what it replaced is kept.

## Moving to another machine

1. Make and download a backup.
2. Install {{product}} on the new machine and open it.
3. Restore the backup there and restart.
4. If your media is at different paths on the new machine, edit each library's folders in **Admin → Libraries**.
