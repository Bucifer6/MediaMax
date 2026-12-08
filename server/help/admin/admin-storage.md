---
title: Storage and disk spin-down
summary: Let NAS hard drives sleep while nobody is watching, and keep the server's own files on an SSD.
section: admin
audience: admin
keywords: storage, disks, nas, spin down, sleep, standby, hdparm, smartctl, maintenance window, disk-friendly mode, inotify, polling, ssd, unraid, synology, truenas
related: admin-libraries, admin-backups
order: 13
---

**Admin → Storage & disks** helps hard drives in a NAS stay asleep when nobody is watching.

## 1. Keep {{product}}'s own files on an SSD

The data folder (database, artwork cache, thumbnails, scrub previews, subtitles, backups) and the transcode folder are written all the time. Put them on an SSD or cache pool, not on the media disks.

- **Synology**: map `/config` (and the transcode folder) to an SSD volume.
- **Unraid**: use `/mnt/cache/appdata/vibe` for a new install, not `/mnt/user/appdata`. Keep the existing folder mapping when upgrading.
- **TrueNAS SCALE**: put config and transcode datasets on an SSD pool.

## 2. Detecting new files

**Detect new files** is **Automatic** by default: folders on local disks use change notifications, which never wake a sleeping disk; folders on network shares (`\\server\share` paths and Linux network mounts) are checked every **Poll every (minutes)** (15 unless you change it, at least 5). Each check reads only folder timestamps and scans only the folders that changed, so new films and episodes on a share show up within that time. If your NAS's disks sleep, a longer interval (or disk-friendly mode) lets them rest. A library folder that can't be reached when Vibe starts (share offline, drive not mounted yet) is tried again every few minutes, and scanned once it's back.

## 3. Disk-friendly mode

Turn on **Only touch media disks in the maintenance window** and set **Window starts** and **Window ends** (for example 02:00–05:00, server time). Scheduled scans, thumbnail and preview generation, intro detection, DJ analysis and HDR detection then wait for the window. Playback, manual scans and scans caused by real file changes are never held back.

**Piggyback on awake disks** (on by default) runs a disk's waiting work while it's spinning anyway, for example because someone is watching something from it.

## 4. Disk state (Linux, optional)

**Check whether disks are asleep (Linux)** asks `hdparm` or `smartctl` without waking the drive. In Docker this needs access to the disk devices. Without these tools disks show *Idle* or *Unknown*; nothing breaks.

The **Libraries & disks** card shows each library's disks and their state (*Active*, *Idle*, *Standby (asleep)* or *Unknown*).
