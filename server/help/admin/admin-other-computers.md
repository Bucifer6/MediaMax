---
title: Let other computers help
summary: Install Vibe Worker on another Windows PC, approve it, and let it convert films for your server.
section: admin
audience: admin
keywords: vibe worker, other computers, another pc, second computer, helper, worker, approve, code, request, garage pc, pause, battery, in use, tray, icon, background service, update, memory, remove, ask again, slow server, convert, transcoding
related: admin-transcoding, buffering, admin-updates, admin-security
order: 6.5
---

When a device can't play a film as it is, {{product}} converts it. That is a lot of work for a small server. Another Windows PC at home can do it instead, with or without a graphics card. You install a small program there, **Vibe Worker**, and approve the PC once. From then on it helps by itself.

The PC reads each film over your home network and keeps no copy. It needs no shared folders.

## What you need {#needs}

- A PC with Windows 10 or 11 (64-bit) in the same home network as the server. A network cable is better than Wi-Fi: 100 Mbit/s carry about three Full HD films at once.
- Not the PC that the server runs on. That one converts films already.
- For Linux, a Mac or Docker there is a command instead: see [Other computers](help:admin-transcoding#other-computers).

## Install Vibe Worker {#install}

1. On the other PC, open {{product}} in a browser, sign in as an admin and go to **Admin → Server settings → Transcoding → Other computers**.
2. Under **Add another computer**, press the download button and open the file.
3. Windows may warn about an unknown publisher. Press **More info**, then **Run anyway**. Where *Smart App Control* is switched on, Windows can refuse the program altogether: then this PC can't help.
4. Choose how it is to run (see [below](help:admin-other-computers#background)). If you aren't sure, keep what is picked.
5. At the end the page of Vibe Worker opens. Give the PC a name and press **Get started**.

Setup refuses a folder that other people who use the PC could change, and names one that is safe. It is easiest to keep the folder it suggests.

## Connect and approve {#approve}

1. The page finds your server by itself. Press **Connect**. It shows a code of six digits.
2. Open {{product}} in a browser, or in the newest phone app, and go to **Admin → Overview**. There it says that the PC wants to help, with a code.
3. **Compare the two codes.** Press **Approve** only if they are the same. If they aren't, or if nobody in your house has just done this, press **Decline**.
4. The PC tests its hardware. That takes about a minute. Then it helps.

A request counts for 10 minutes. After that, press **Ask again** on the PC and approve it once more.

With **New computers may ask to join** switched off, no new PC can ask. Those that you have approved go on helping.

## If the server isn't found {#not-found}

- Is the server switched on, and are both computers in the same network? A guest Wi-Fi is a network of its own.
- Is a VPN running on one of them? Switch it off and press **Search again**.
- Does the server run on Windows? Then its network must be set to *Private* in Windows' settings.
- Does the server run in Docker? Then it often can't be found by itself. Press **Type the address** and type what you use in the browser at home, for example `192.168.1.20:8484`. If the page then asks about two addresses, press **Go on**: with Docker that is normal. If the server moves to a new address later, type that on the PC too.
- Does a reverse proxy pass everything on to the server? Type the server's own address, not that of the proxy. If the proxy runs in a container on the server's own PC, other computers can be refused all the same: add it under **Admin → Network & HTTPS** as a trusted proxy (see [Network & HTTPS](help:admin-network)).

## When it helps {#use}

Under **Other computers** each PC has the choice **Use it**:

| **Use it** | What it means |
|---|---|
| **Automatically** | The PC gets a film whenever it does that best. A PC that you have just approved begins with this, unless **Only when the server is busy** was chosen for it before. |
| **Only when the server is busy** | It gets a film only when nobody else does it comfortably. |
| **Never** | It gets no films. |

In Advanced mode your own list counts too. The devices of an approved PC come to the end of that list by themselves, and you can move them. Live TV and some other films are always converted on the server.

**Pause** gives the PC a rest until somebody presses **Go on**. You can do that under **Other computers**, and anybody at the PC can do it there. Films that it is converting go on elsewhere or are finished there.

The PC also holds back by itself:

- **While somebody uses it**, if you want that: switch on **Convert only when nobody uses this computer** on its page. Used means a key or the mouse in the last 5 minutes, a full-screen program, or other programs that keep the processor busy. Without the switch it goes on helping, but its own programs come first.
- **During a game or another full-screen program** it gets a film only when nobody else does it comfortably. With the switch above on, it takes no new films then.
- **On battery** a notebook takes no new films. Plug it in, also for the hardware test.
- **Asleep** it can't help. While it converts a film it stays awake. To have it ready at any time, set a longer time in Windows' power settings.

## What each state means {#states}

| Under **Other computers** | What it means |
|---|---|
| *Garage PC wants to help convert films* | It is waiting for you. Compare the codes, then press **Approve** or **Decline**. |
| *Approved, but not connected yet.* | It should connect within a minute. If not, look at the page on that PC. |
| *It is testing its hardware for the first time.* | Wait about a minute. |
| *Ready* | It helps when it is needed. |
| *Converting 2 films* | It is at work. |
| *Paused* | Somebody pressed **Pause**. Press **Go on** when it may help again. |
| *On battery* | Plug it in. |
| *Waiting because somebody uses that computer* | Somebody has used a key or the mouse there, a full-screen program is running, or other programs keep the processor busy. It goes on by itself, about 5 minutes after that is over at the latest. If it still waits although nobody is there, open **Vibe Worker** from the Start menu on that PC: its icon may be closed. |
| *Asleep since 21:40* | It went to sleep or was shut down. It comes back by itself when it is on. |
| *Not reachable since 21:40* | It is switched off, it is just installing an update (that takes a minute or two), or its network broke: it comes back by itself when that is over. As a tray app it is also away while you are signed out there. If somebody has pressed *Exit* at its icon, open **Vibe Worker** from the Start menu on that PC. |
| *Helps only when the others are busy: it was lost three times within an hour.* | Its connection isn't steady. A network cable often helps. It gets films as before once it has held for an hour. |
| *Helps only when the others are busy: a full-screen program is running there.* | That ends with the program. |
| *This computer is in the list twice.* | It was paired by a command before, and now it has Vibe Worker. Press **Remove** at the older entry, and stop the command on that PC. |
| *Update this server first.* | The PC can't get the version that your server has, because GitHub only offers a newer one. Update the server, then the PC can follow. |
| *The update to Vibe 1.0.70 didn't work. Press Update to try it again.* | It goes on helping meanwhile. If you don't press **Update**, it tries again by itself a day later. |

On the PC itself the page of Vibe Worker can also say this:

| On the PC | What to do |
|---|---|
| *An admin has removed this computer.* | Press **Ask again** if it is to help again, and approve it. |
| *Vibe was set up again, or another computer is posing as it.* | Did you set up the server anew, without a backup? Then press **Ask again** and approve the PC. If you didn't, don't press it: find out first which computer answers there. |
| *Vibe doesn't recognise this computer any more.* | The server was probably restored from a backup that was made before you approved this PC. Press **Ask again** and approve it. |
| *Another computer uses the same pairing. Was this disk copied?* | Two PCs say that they are the same one, mostly because the disk of one was copied to the other. Press **Pair this computer anew** on the PC that says this, and approve it. |

## In the background or beside the clock {#background}

Setup asks how Vibe Worker is to run. You can change that later on its page, under **Settings**.

- **As a background service: helps from the moment Windows starts**. Nobody has to sign in. This is right for most PCs.
- **As a tray app: helps only while you are signed in**. Choose this if the graphics card works only then. The page says so when that is the case.

When an administrator changes that while the person who set it up isn't signed in, it goes on as it is for now: the page says that the other way waits until that person is signed in and allows it. If nobody is known as that person, run the setup of Vibe Worker again and choose there.

Both show an icon beside the clock. Windows may hide it behind the small arrow there. Double-click it to open the page, or right-click it for its menu. That menu is in English: with *Pause* Vibe Worker stops helping for now, and with *Go on* it helps again. If the icon isn't there, open **Vibe Worker** from the Start menu.

Everybody at the PC can see the page and press **Pause**. The person who set it up can change everything else too, after opening it from the Start menu. So can an administrator of this PC: right-click the icon and choose *Change settings…*. If setup asked for the password of another account, the person who set it up is the one who was signed in to Windows.

## Updates {#updates}

Vibe Worker follows your server. After the server is updated, each PC fetches the same version from GitHub and installs it when it isn't converting a film. Windows asks nothing.

- On a Windows server installed with the setup program the switch for this is **Install updates automatically** on the page **Admin → Updates**. **Check for new versions automatically** has to be on there too.
- On every other server it is **Update the other computers automatically**, under **Other computers**.
- When one of these is off, press **Update** beside the PC.

On a very slow PC the icon can stay away after an update until somebody signs in again. Opening **Vibe Worker** from the Start menu brings it back at once.

## How much memory it takes {#memory}

| What the PC does | Memory |
|---|---|
| Waits for films | about 100 MB |
| Each Full HD film | about 0.4 GB |
| A 4K HDR film | 0.9 GB with 4 processor cores, 1.1 to 1.3 GB with 8 |

A PC that is short of memory gets no film for which there isn't enough.

## When something changes {#changes}

- **A new name, a new test:** press **Rename** or **Test hardware again** under **Other computers**.
- **A new graphics card** is tested by itself. In Advanced mode it gets an entry of its own in your list, and you can remove that of the old card. If it doesn't work in the background, run the setup of Vibe Worker again: that finds out how Windows lets it work.
- **The PC helped by a command before:** use one or the other, never both. Vibe Worker gets an entry of its own at the end of your list. What you had set by hand at the old entry isn't taken over. To go back to the command, press **Remove** at the new entry and set the old one from **Never** to **Automatically**.
- **The server has a new address:** the PC looks for it by itself. With a server in Docker, press **Type the address** on the PC.
- **The server was set up anew without its backup:** press **Ask again** on each PC and approve it once. With the backup nothing needs to be done.
- **Two servers from the same backup:** let only one of them run. The PCs can't tell them apart.
- **Another server:** press **Change server** on the PC. If the page then says that the old server couldn't be told, press **Remove** there.
- **The PC is to stop helping:** uninstall Vibe Worker in Windows' settings. If you have its settings deleted too, it disappears from the list. If it is still there, press **Remove**.

## How safe is it? {#safe}

- **Compare the codes each time.** A computer that you approve can read the films it converts, and decides what their picture looks like. It gets no accounts, no settings and not the library.
- **A computer that only pretends to be your server** could approve the PC itself and use its computing power. It gets nothing from your real server. So look under **Other computers** at the end of the setup. If the PC isn't listed there, press **It isn't there**.
- **Somebody who can redirect traffic inside your home network** could get in between. Only a server that is opened with `https://` prevents that (see [Network & HTTPS](help:admin-network)).

When you ask for help, the file from **Admin → Activity & logs → Download diagnostics** can name films, viewers and your computers. Look through it before you share it.
