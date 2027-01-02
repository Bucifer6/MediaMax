# Apps in another place: Sonarr, Radarr and the rest, wherever they stand: design

Date: 2027-01-02 · Status: checked by two readers, waiting for the owner's yes · Step 3 of 4 (server fixes,
Vibe Worker app, **apps and workers elsewhere**, copies prepared ahead)

Each thing here has one of three marks. **[owner]**: decided by the owner. **[shown]**: shown to the owner, who hasn't
objected, so it is still a proposal. **[my call]**: settled by the writer, and open to a no. A mark at a heading counts
for all below it that has none of its own. Starting values that the builder may move are marked *(start)*.

## In short

Vibe works with Sonarr, Radarr, Lidarr, Readarr and Bazarr wherever they stand: at home, on a PC or NAS in another
house, on a rented server, or in several of these at once. An admin sees them all in one list and adds them in one way.
Finished files come home by themselves, synced or over a mounted drive, and Vibe knows what is on its way. The design
has four parts:

1. **Files and apps of one kind.** Folders are matched correctly, a file counts only when it is whole, a title whose
   file is missing for a while keeps its place, two Radarrs aren't mixed up, and Vibe follows what was imported
   elsewhere until it is here. Apps that can be reached through a private network or an https address are easy to add.
2. **Vibe Worker passes on the apps (Windows).** A program in the other place connects out to Vibe at home. Nothing is
   opened there, and the apps' keys stay there.
3. **The same for a NAS, Linux and Docker**, without administrator rights where the computer allows it.
4. **Helpers elsewhere convert films too.** This changes an earlier decision and needs the owner's yes.

They go out in five releases, each useful by itself, with the owner's case as early as possible: first the repairs of
part 1, then the helper for Windows together with everything that follows files, then the help around direct addresses,
then parts 3 and 4 ("Sizes, and a sensible order").

Parts 1 and 2 are described so that they can be planned from here. Parts 3 and 4 are shorter; "What must be right from
the beginning" says what the first two have to prepare for them.

## Why

The owner's Sonarr, Radarr and the rest run on a Windows PC in another place. Finished films reach the home server by
themselves, "synced or mounted". Asked how the two should be connected, the owner said: "Keep it inside Vibe". Asked
whether Vibe can be opened from outside: "Yes, with https". And for everybody else: "Vibe should be flexible though and
allow for all scenarios".

| Today | Effect in such a home |
|---|---|
| Vibe has to reach each app at an address | Apps in another house need an open port or a private network |
| An app's message about an import leads to one look at the folder, a few seconds later | A file that arrives half an hour later is found only when the folder is next looked at, and nobody can see that it is on its way |
| A file that is gone at a scan is removed with its title | A synced folder that is rebuilt, or an upgrade that takes an hour to arrive, can cost watched marks |
| Library folders that are a whole drive (`X:\`), or differ in upper and lower case, aren't matched to an app's message | The import isn't picked up at once |
| All apps share one message address | Two apps of a kind are told apart by their names |
| A request that can't be sent ends as *failed* until someone presses Retry | Every break of the line needs a hand |

## Goals

- **[owner]** Every home in the table below is served, or is told plainly what it can't have and which way is left.
- **[owner]** The owner's case works without opening anything in the other place and without a private network, and it
  comes first.
- **[shown]** From "Add apps from another place" to the apps in the list: one link, one comparison of six digits, one
  Approve.
- **[shown]** Requests, queue, calendar and health look and work as if the apps stood at home.
- **[shown]** An admin can see at any time what was imported elsewhere and isn't here yet. Nobody is told "ready to
  watch" before the whole file is here.
- **[shown]** No watched mark is lost because a synced or mounted file was away for less than 7 days. **[my call]** Days
  on which it couldn't have come don't count (1.3).
- **[shown]** A break of the line loses nothing, however long it was: what was imported and what was asked for meanwhile
  is made up for by itself.
- **[my call]** Someone whose apps all stand at home notices only the repairs.

## The scenarios

**[owner]** that they are all covered, and that the first row comes first. **[my call]** how. "Helper" is Vibe Worker
with the duty "passes on apps". "Direct" is an app that Vibe reaches at an address, as today.

### Where the apps stand

| Who | What they use | What serves them | What they can't have, and why |
|---|---|---|---|
| **The owner:** apps on a Windows PC in another place, server at home with an https address | Helper | Parts 1 and 2 | The apps' own pages don't open from Vibe (no "Open" link): the helper passes on a fixed list, not web pages |
| Apps at home, on any system | Direct | As today; part 1 improves files | Nothing |
| Apps on a NAS, Linux PC or in Docker elsewhere | Helper there. Before part 3: a helper on any Windows PC in the same house, or direct | Part 3; part 2 or 1 before | – |
| Apps on a rented server with root rights | Helper in Docker or as a service | Part 3; direct before | – |
| Rented server without administrator rights | Helper as a plain program in the own folder, if the provider allows own programs; else the https address that the provider gives each app | Part 3; part 1 | With a provider's address, the key and lists travel through that provider's entrance |
| The same private network at both ends (Tailscale, WireGuard, a VPN between routers) | Direct, at the address in that network | Part 1 with the guide | Nothing. Files are still a matter of their own |
| Apps behind an https address, a provider's or one's own | Direct. If the browser asks there for a name and a password first, Vibe can send those too (1.7) | Part 1 | Behind a sign-in *page* (a provider's login, Cloudflare Access) only a helper works. Where own programs aren't allowed either, **no way is left** but to ask the provider for an address without that page |
| Several places, or home and elsewhere mixed | Any mix; each place is a group in the same list | Parts 1 to 3 | – |
| Several apps of one kind (HD and 4K, two houses) | Each is an app of its own, one is the default for requests | Part 1 | One request goes to one app, plus the 4K one if 4K was asked for; no spreading by free space |
| Apps on several computers of one place | One helper, which reaches the others in that network | Part 2 | – |

### Where the server stands

| Server at home | Helper elsewhere | Direct |
|---|---|---|
| On Windows, Linux, NAS or in Docker | The same in all four. In Docker the https address comes from the proxy or tunnel in front | The same. In Docker a private network has to be usable from the container (the guide says how) |
| Reachable by https with a valid certificate, on any port | Works | Not needed: Vibe calls the apps |
| Reachable by plain http only, or with a certificate of its own making | No **[my call]**. The page says so and leads to the guide for a free certificate | Works |
| Reachable only within a private network | Works if it gives a real certificate (`tailscale serve` does) and the other PC is in that network; otherwise direct is the simpler way anyway | Works |
| Not reachable at all (no open port possible, shared internet address) | A tunnel gives it an https address without opening anything. **Tailscale Funnel** needs an account and no domain of one's own. **Cloudflare Tunnel** needs a domain of one's own at Cloudflare; its quick tunnels without one change their address at each start and don't do. Only lists go through it, no films, so their limits don't matter here | Works with a private network, or if the apps have an https address |

A tunnel puts Vibe's sign-in page on the internet too. Someone who wants it only for the apps can let just two paths
through, `/connect` and `/api/v1/workers/away/`; both tunnels can do that, the guide says how, and Vibe's own test of
the address (2.2) is content with it.

Vibe builds no entrance of its own **[my call]**: it would be a server that somebody has to run, pay and trust for
everybody. No reason strong enough was found, because each such home has a tunnel or a private network as its way.

### How the files come

| Way | What serves it | What they can't have, and why |
|---|---|---|
| Synced to a disk at home (Syncthing, Resilio, rclone, rsync) | Part 1: followed until the whole file is here | A percentage from the sync program: Vibe sees only the file at home |
| A mounted network drive (SMB, NFS over a VPN) | The same, by looking, since such drives don't report changes | New files show after the drive's own delay |
| A mounted cloud drive (rclone, a provider's program), also as a drive letter on Windows | The same, and looked at even though Windows calls it a fixed disk | The mount's own folder memory can add minutes (rclone: 5 by default). The guide says which setting |
| The same folder for apps and Vibe | At once, as today | – |
| Nothing brings them home | Requests, queue and calendar work. "Not here yet" says what is missing | Vibe doesn't carry the files itself (see Non-goals) |

Helper PCs elsewhere that convert films come with part 4. Until then they are told that they can help only at home.

## Non-goals

- **[owner]** Carrying the files home. They already come by themselves. Vibe follows them; it doesn't copy.
- **[shown]** Converting films elsewhere before part 4.
- **[my call]** Opening the apps' own web pages through the helper, and apps other than the five (Prowlarr, download
  programs).
- **[my call]** An entrance, relay or account of Vibe's own on the internet. Setting up somebody's VPN, tunnel or
  certificate from within Vibe: there is a guide.
- **[my call]** Changing anything in the apps' own settings in another place. At home "Set up webhook" stays as it is.
- **[my call]** One installation of Vibe Worker for two servers.

## Anti-goals: these would mean failure, even if it technically works **[my call]**

- An app's key leaves the place where it was typed, in a message, a log or a backup of the server.
- The helper becomes a door into the other house: an address, file or action outside the fixed list.
- Watched marks, lists or ratings are lost because a drive, a sync or a line was away.
- Somebody gets "ready to watch" for half a film. Time alone never turns half a film into a whole one.
- A film that is whole is held back for more than 30 minutes, if it can show by itself that it is whole (1.2). One that
  can't show it is never hidden without a word: an admin sees it, with *Use it as it is*.
- Strangers on the internet can keep a helper, at home or elsewhere, or an invited computer from joining, or learn from
  the entrance what this server has.
- The admin has to choose between "relay", "webhook", "VPN" and "mapping" on a page before anything works.
- An app at home behaves differently because there is such a thing as another place.

## Constraints **[my call]** unless marked

- The Vibe Worker of 1.0.69 and its servers go on working together. Parts 1 to 3 only add to the database, so going back
  to the version before stays possible.
- Installed phone and TV apps keep working: no field disappears, no status has a new word. Only added fields.
- **[owner]** A Windows PC in the other place. **[my call]** Windows 10 or 11, as for Vibe Worker today.
- Only connections going out from the other place, to one https address, whatever its port.
- The apps as they are, in the versions that Vibe works with today. No plugin and no change in them.
- The repository and the help are public. No new dependency is expected.
- Sleeping disks aren't woken to look for a file (the rules for sleeping disks stay).

## Approaches

| | Good | Bad |
|---|---|---|
| A. A private network between the places, and Vibe reaches the apps as today; only the repairs are built | Little to build. Encrypted. Serves NAS and rented servers at once | A second product to install, sign in to and keep alive at both ends. Not "inside Vibe". Often impossible on a rented server |
| **B. A helper there connects out to Vibe and passes on what the apps say (picked for the owner's case)** | Nothing opened there, no other product, keys stay there | A program to build and keep safe. The home needs an https address |
| C. Open the apps to the internet at the other end | Nothing to build | Ruled out: a port open to the world for programs with full power over the files there |

**[owner]** B for their case ("Keep it inside Vibe"), and A must go on working and be easy. **[shown]** all three, with
C ruled out. Part 1 builds what A and B both need; part 2 builds B. Both end in the same list. Which way an app is
reached is then known in two places only: where a question to an app is sent, and where the list shows and changes it.
Today more places go by an app's address and key; 2.5 names them.

## Calls I made for you **[my call]**

| # | Call | Instead of |
|---|---|---|
| 1 | Vibe Worker gets a second duty, "passes on apps". No second program | An app of its own to build, sign, update and explain |
| 2 | https with a valid certificate is compulsory for the helper, without "go on anyway". **No exception for private networks:** a program can't be sure that an address belongs to an encrypting network, and none is needed, because in such a network Vibe reaches the apps directly | An exception that is right only for some VPNs |
| 3 | The pairing of Vibe Worker is used again. An invitation only lets a computer *ask* from outside; the six digits and Approve decide | An entrance that anybody may knock at |
| 4 | What was imported is learnt from the app's own history. **It is read page by page, newest first, down to the last line that Vibe knows**, and not from `/history/since` as first planned: that one gives everything since a date in one piece and depends on both clocks agreeing | A webhook from there, which needs an entrance for the app, a change in it, and is sent only once |
| 5 | So the app's history is the memory for a broken line. The helper stores no messages | A second memory that can fill up, or disagree with the app |
| 6 | Requests wait on the server for as long as the place exists, and are sent when the line is back | Sending from the helper's memory, which could act on a request that was withdrawn meanwhile. Or giving up after some days |
| 7 | An app's answer goes home as its own https request with a one-time ticket. Only small messages use the line | A list of 20 MB that blocks the line |
| 8 | The server names an action ("add this film"), and the helper builds the question to the app and cuts the answer down to what Vibe uses | Passing on addresses and whole answers, with a filter in between |
| 9 | Inviting, approving and changing need an administrator signed in on a device. Never an API key | Another program giving out a way in |
| 10 | Missing titles are kept for 7 days only in folders marked "filled from another place", or while an upgrade is on its way. The days stand still while the file couldn't have come | Keeping what was really deleted at home, or losing marks because a line was away for two weeks |
| 11 | Half a file is told from a whole one by its size and by looking into it, never by waiting alone | "It has stood still for half an hour, so it must be whole" |
| 12 | The helper's apps, and the computers that pass them on, have records of their own, apart from the direct apps and the helpers at home | One list, which older pages save as a whole and could empty, and which older servers would misread |
| 13 | Two ways to add, by what the admin has: "a computer there" or "an address" | A page of connection types |
| 14 | The owner's case before the help for direct addresses, which work already today | Building all of part 1 first, of which the owner could use only half |

---

# Part 1. Files, and apps of one kind

1.1 to 1.4 are the repairs of the first release. They help every home, the owner's from the first day. 1.5 to 1.7 follow
what was imported elsewhere; both ways need them, and they come with the helper. 1.8 and the rest of 1.7 follow.

## 1.1 Folders are matched correctly **[shown]**

One shared function answers "is this path in this library folder?" for the scanner, messages, arrivals and suggestions.
It knows a whole drive (`X:\`), the top of a share (`\\nas\films`), either slash, and a folder name that is the
beginning of another (`Films` and `Films 4K`). It ignores upper and lower case where the paths are Windows paths, and
compares names in one Unicode form. The scanner's own rule (`scanScope`) is the model. It works on text, so that it can
be tried on Linux for Windows.

**A path that an app names is only text** **[my call]**. It is compared with library folders and with the files that
Vibe has scanned. The disk is touched only when the path lies in a library folder, and still does once `..` and links
are resolved. Names of devices, network paths outside the library folders and overlong paths are dropped. So nothing
that an app or a helper says can make the server look anywhere else, or connect to another computer.

## 1.2 When a file is whole **[shown] that only whole files count, the rule [my call]**

Half a film must never count as a film, and a whole one mustn't be held back for nothing. One function answers "is this
file whole?". It is asked in marked folders (1.3) for every new or changed film, episode, song or audio book, and
elsewhere only for a file that Vibe waits for (1.6). Everything else is taken in as today.

It looks at four things, all without reading the film through:

- **Size:** the one that the app gives (1.6). For a missing title that comes back it is the size in its own record.
- **Its own word:** most formats (MKV, MP4, AVI) say at the front how long the file is. The word *fits* when at least so
  much is there.
- **Filled:** the end and 16 places all over the file *(start)* hold data, and not only zeros. Some programs reserve the
  full size first and then write several parts at the same time, the last one among them. So neither the size nor the
  end alone says enough.
- **Still:** size and time of change are the same as 30 s ago *(start)*.

| Size | What else Vibe sees | Result |
|---|---|---|
| As announced | Filled | **Here, at the first look.** At the second one if the file changed in the last 30 s |
| As announced | Only its very end is zeros | Padding. Here after 30 min without a change *(start)* |
| Larger than announced | Filled, and its own word fits or it has none | Here after 30 min without a change: somebody changed its tags or repackaged it |
| Smaller than announced | Filled, and its own word fits | The same |
| Not known | Filled, and its own word fits | Here at the second look |
| Not known | No word of its own; the apps have been asked and know no size for it | Here after 30 min without a change |
| Not known | No word of its own, and the app can't be asked just now | Held back until it can be asked |
| **Anything else:** smaller without a word of its own, a word that doesn't fit, empty places in the middle | | **Not whole, however long it stands still** |

- **If the size differs, the app is asked again** for the file by its number. What it says now is the announced size.
- If the size is as announced and only the own word disagrees, the size wins: then the file is just as it is there.
- The 30 minutes count from the last change that Vibe has seen, not from the import, and begin anew with each change.
- **Held back** means: not in the library, no title, no notice, no work on it, no "damaged file". An older file of the
  title stays in use, unless it was written over (1.3).
- **Nothing is held back in silence.** An admin sees each such file, and after a day without a change *Use it as it is*.
  A file waits for an app as long as that takes; when its place is removed, the admin decides. Until *On its way* exists
  (1.6), these lines stand in *Needs attention*.
- A file that was found whole isn't asked about again until its size or time of change is another one. Files that are in
  the library when a folder gets its mark stay as they are.

## 1.3 A title whose file is missing keeps its place **[shown]**

**Where:** in library folders with the mark "filled from another place", and in any folder for a title that has an
upgrade on its way. Everywhere else a deleted film goes as today.

**The mark** belongs to a library folder. It is a switch in the library's settings: *Filled from another place: "Files
here are brought by a sync program or come from a mounted drive. Vibe looks for new files more often, waits until they
are whole, and keeps titles for 7 days when their file is missing."* It also means: the folder is looked at regularly,
even where the system calls it a fixed disk or reports no changes, and a growing file is followed for as long as it
grows.

- **From the first release on** it can be set by hand. *What's new* says so, and where a library folder is a network
  drive, one line in the library's settings asks: "Does a sync program or a drive from elsewhere bring these files?"
- **Once apps in another place are known** it is set by itself, as soon as their files are matched to that folder (1.5).
  Until that is clear, all library folders of that kind count as marked. So titles are protected in the first days too,
  when a sync is most likely to be rebuilt.
- Switched off by hand, it stays off.

**How [my call]:** the file's row stays and gets the time in `media.missing_since`. So the title keeps everything that
hangs on it: watched marks, positions, lists, ratings, artwork.

- **The same file is back,** with the size in its record, and is whole: the time is cleared, nothing else happens. No
  "new in the library". A smaller one is on its way (1.2).
- **Another file of the title is here** (an upgrade): the missing row goes at the next scan. Found under another name or
  folder: what was watched moves over, as for renamed files today. If the title's folder has a new name too, the same
  TMDB or TVDB number in that library counts.
- **A new version is being written over the old file:** the old one can't be played any more. The title counts as
  missing until the new file is whole.
- **After 7 days** *(start, one fixed value, no setting)* the title goes as today.
- **Only days on which the file could have come are counted [my call].** They stand still while its place isn't
  connected or its folder can't be read, while an upgrade of that title is on its way, and while other files from there
  are overdue and none has come since. What goes with a title can't be brought back; waiting costs nothing but a grey
  poster.
- A film that somebody deletes there on purpose looks the same from here. It stays grey for 7 days too, and *Remove now*
  is for those who don't want to wait **[my call]**.
- The guards for a whole folder that can't be read stay in front of this: then nothing is marked at all.

**Who has to know [my call].** Some code asks for files (`media`), more of it asks for titles (`items`) and takes it
that each has a file. So there are two shared conditions, "this file is here" and "this title has a file here", and a
test that lists the readers of both tables. There are about 120 places of the first kind and 470 of the second; most of
the second only show a title and need no change. What each has to do:

| What | A title whose file is missing |
|---|---|
| Library pages, search, collections, lists, counts, watched marks | Stays, greyed |
| Play, random play, Next Up, Continue Watching, queues, downloads, rows that suggest something to play | Skipped |
| Recently added, notices of new titles | Not shown, and not new when it is back |
| **Requests and Discover:** "available", the seasons in the request window | Not there. A request is never *available* because of it. Discover says "Was in the library until yesterday; its file is missing just now", and it can be asked for |
| Quality marks, duplicates, sizes, conversions, analysis, checks for damaged files | Its file doesn't count |
| Jellyfin and Subsonic apps | Left out, because they have no word for it. Its watched marks are kept |

What people see: the poster stays, with a small cloud mark for administrators. On the title's page:

```
 Heat (1995)
 [ Play ]  (greyed)
 This film's file isn't here at the moment. It was last here yesterday at 21:10.
 Administrators also read: If it doesn't come back, Vibe removes the title on 9 January.  [Remove now]
 or, while the days stand still: It stays here until Garage is connected again.           [Remove now]
```

A device with an old app that presses Play gets the same first sentence as an error. Missing episodes say the same in
their row.

## 1.4 Two apps of one kind **[shown]**

- **Each app has its own message address** **[my call]**: `/api/v1/arr/webhook/<token of that app>`. Vibe knows who
  speaks without guessing from names. The shared address of today goes on working. With two apps of a kind, those that
  still use it show "Webhook needs updating", and *Update webhook* changes it.
- **The default for requests.** With two apps of a kind (4K ones aside) the list shows at one of them "Requests go here"
  and at the others *Send requests here*. Nobody with one app sees anything of it. Until somebody chooses, it is the
  first in the list, as today. Whoever approves can choose another for one request, as today.
- **A request remembers which apps took it.** Progress, "also remove it from Radarr" and searching again go to those.
  For older requests Vibe looks in all, as today.
- **Bazarr** is asked with the app that knows the title, and once there are places only with apps of its own place.

## 1.5 Which folder is that here? **[my call]**

An app says `D:\Media\Films\Dune (2021)\Dune.mkv`; at home it is `X:\Films\Dune (2021)\Dune.mkv`. Vibe finds the pair by
itself, for each root folder of the app:

- It looks for files with the same name and size among those it has scanned in the libraries of the right kind. What
  stands below the root folder is cut off from both paths. What is left is the pair: `D:\Media\Films` and `X:\Films`.
  The app's side is never cut shorter than its root folder.
- **Which files:** the newest imported ones in the app's history, until each root folder has 50 or 2,000 lines are read
  *(start)*. This reading is apart from that for files on their way (1.6), which goes back 7 days only.
- **If that gives too few** (a new app, or one that found its files by itself), the app's list of titles is compared
  with the library by TMDB or TVDB number and folder name.
- **Clear** is: at least 5 found, 90 % of them agree *(start)*, and no second answer. Then it is set by itself and said:
  "Films from `D:\Media\Films` are in `X:\Films` here (47 of 50 found)", with *Change*.
- **Same path here and there:** nothing is needed, and nothing is said. That too is seen from the scanned files.
- **Not clear:** one question, at the app and in *Needs attention*:

```
 Where do films from "Radarr" arrive?
 Radarr puts them in    D:\Media\Films
 Here that is           ( ) X:\Films          library Films, 3 of 50 found
                        ( ) E:\Kids           library Kids, 0 of 50 found
                        ( ) Another library folder…
                        ( ) They don't come here
                                                                     [Save]
```

Each root folder is asked for by itself. "They don't come here" ends the following of files for that folder and is no
fault. After a change, the files that are on their way are looked for again at the new place. A pair set by hand is
never changed by Vibe. The pairs live where path mappings live today, and today's mappings stay as they are.

## 1.6 On its way

**Where the news comes from [my call].** An app at home with a working webhook: its message, as today. An app in another
place, by helper or address: its history, asked every 60 s *(start)*, and every 1, 2, then 5 min while it can't be
reached. If such an app also sends messages, they count as well, and one file is still one line. A message or a history
line **never deletes** anything; it only tells Vibe where to look.

**At home nothing changes.** In a folder without the mark the scan comes 10 s after the message, as today. Vibe waits
for a file there only if it isn't there then, or is smaller than the message says.

**The apps' history**, checked in the official sources of the four (Bazarr only fetches subtitles; those are found with
the folder):

| Point | What holds |
|---|---|
| Each minute | `GET /history?page=1&pageSize=10&sortKey=date&sortDirection=descending&eventType=3`, without the title's data. 3 is "imported" in all four. Usually nothing is new, and that is all |
| Something new | Read from page 1 again, now 100 lines a page *(start)* with the title's data, **with the same page size to the end**: the apps count pages by their size, so another size would skip lines |
| How far | Until a line is as old as the newest one that Vibe knows, at most 50 pages *(start)*. More than that: one normal scan of the folders, and a line in Activity |
| What counts as known | The newest line counts as known **only when the whole gap has been read and every line of it is stored**. Until then Vibe keeps where it began and how far it has come, and goes on one page before that after a break |
| The app was restored or set up again | Vibe keeps number, date and file number of the newest line it knows. If that line is gone or says something else, or the newest number is smaller, it goes by the app's dates once and counts the app as begun anew, since file numbers are then given out a second time. A line with the same path and size is still the same file |
| First time | The last 7 days. What is here is done, what isn't is on its way |
| Path | `data.importedPath`. It is the path at the time of the import |
| Size | In `data.size` only in newer versions (seen in Radarr 5.14, Sonarr 4.0.5, Lidarr 2.3). So the file is asked for by its number: `/moviefile/{id}`, `/episodefile/{id}`, `/trackfile/{id}`, `/bookfile/{id}` give today's path and size. `data.size` is used if that fails |
| No file number (Lidarr 1) | The path there stands for it, and the size isn't known (1.2) |
| One file, several episodes | One line per episode, all with the same file number: one arrival |
| A file that the app found by its own rescan | Isn't in its history. Vibe finds it by looking at the folder |

`/history/since` exists in all four as well, but gives everything in one piece.

**When it is looked for.** At once, then every 30 s for 10 minutes, every 2 min up to 2 hours, every 10 min up to 2
days, then every hour *(start)*. Only that one file and its folder are looked at. A disk that sleeps isn't woken: the
next time it is awake counts.

**When it is here** is said by 1.2. Then the title's folder is scanned, the request becomes *available*, and the notices
go out: in this order, and once.

**Cases [my call] unless marked.**

| Case | What happens |
|---|---|
| A file shows up in a marked folder before the apps have told of it | Vibe asks the apps of that folder at once, and then 1.2 decides |
| Sync programs with names of their own while copying (`.syncthing.…`, `.partial`) | Skipped as today |
| Renamed on the way (`:` became `_`) | A file of the same size in the title's folder counts |
| Renamed in the app later | Before "not here yet" is said, the app is asked for the file by its number: the new path counts |
| The app answers 404 for that number | It was replaced or deleted there, or moved away by the sync. Vibe looks once at the path and size from the history: if the file is here or growing, it goes on with those. Else the line ends without a fault. A replacement has its own line |
| An upgrade | Known by this: the title has a file here. The old file plays on until the new one is here |
| **An upgrade with the same file name** | What lies at that path when the line is made is noted. If it is the file that the library has, with another size than announced, it is the old one, and can't be taken for the new one until it changes. Some programs write the new one over it piece by piece, so as long as it still has the old size it isn't whole either |
| A whole season | One line: "Severance, season 2: 6 of 10 here". Each episode counts as soon as it is here. Notices are put together as today |
| A whole album or a book of several files | One line; *available* as today with the first track, the line stays until all are here |
| It never comes | After a day "not here yet" **[shown]**, after 7 days the line ends, with one line in Activity. If the file comes later after all, it is found in its folder |
| The place or the folder was away | The day and the 7 days count from when Vibe learnt of the file, and stand still while its place isn't connected or its folder can't be read |
| Nothing at all comes from a place | One sentence for all instead of one for each (below) |

**The page.** **[shown]** Admin → Downloads has a fourth tab, *On its way*, in the web and on the phone. It shows what
wasn't here at the first look.

```
 Queue   Calendar   Wanted   On its way (4)
 ------------------------------------------------------------------------------
 Dune: Part Two (2024)            Garage · Radarr            24.1 GB
   Imported there 20 minutes ago, on its way
 Severance, season 2              Garage · Sonarr            6 of 10 here
   Newest imported there 5 minutes ago
 Sicario (2015)                   Garage · Radarr            9.8 GB
   Arriving: 4.1 of 9.8 GB are here
 Heat (1995)                      Garage · Radarr            31.0 GB
 ! Imported there 2 days ago, not here yet
   Expected at X:\Films\Heat (1995)\Heat.mkv       [Look again]  [Stop waiting]
```

On the phone each is a card with the same two lines; the buttons are in its menu. Empty: "Nothing is on its way. What
your apps import appears here until it has arrived."

| State | What the page says |
|---|---|
| On its way | "Imported there {time} ago, on its way" |
| Partly here | "Arriving: {here} of {size} are here" |
| The full size is there, with gaps | "{size} are reserved for it, but parts of it are still empty." After a day without a change also *Use it as it is* |
| Partly here, no change for a day | "Only {here} of {size} are here, and nothing has come since {day}." *Use it as it is* · *Stop waiting* |
| Here, but not sure that it is whole | "{file} is here, but Vibe can't tell whether it is whole. It asks {app} as soon as {place} is connected." *Use it as it is* |
| Folder unknown | "Imported, but Vibe doesn't know where files from {app} arrive." *Choose the folder* |
| Folder not reachable | "`X:\Films` can't be opened just now. Vibe looks again when it is back." |
| Over a day | "Imported there {time} ago, not here yet" with the expected path |
| All from one place over a day, 3 or more *(start)* | "Nothing from {place} has arrived since {day}: {count} files wait. Is the program that brings them home running?" The single lines are folded up below it |

Administrators get one line in the bell for files over a day old, at most once a day for each place *(start)*. Whoever
asked for the title reads under their request "Downloaded, on its way to your library" instead of "Processing"; the
stored status stays `processing`, and old apps show that.

## 1.7 One list, one way to add **[my call], the wish [owner]**

Admin → Server settings → Media automation:

```
 Your apps                                                            [Add apps]

 At home
   Radarr            http://192.168.1.20:7878      Healthy        Scans on import
 Garage   · through Vibe Worker on GARAGE-PC       Connected
   Radarr            Requests go here              Healthy        Checked a minute ago
   Sonarr                                          Healthy        Checked a minute ago
   Bazarr                                          Healthy
   Files arrive in X:\Films and X:\Series          [Change]
 Rented server   · at an address
   Sonarr            https://me.example.net/sonarr Not reachable since 14:05
```

*Add apps* asks one question at a time:

```
 Where do the apps run?
   [ At home, in the same network as Vibe ]
   [ In another place ]

 In another place: how do you want to connect?
   [ With a computer there ]       Recommended. A small program there connects to Vibe. Nothing has to be opened.
   [ I have an address for them ]  From a provider, or in a private network such as Tailscale.
```

- **At home** and **I have an address** open today's form, in this order: address, key, test. Vibe finds out which app
  answers and fills in the kind and name; profiles and folders come preset with the app's first ones, under *More*. With
  "an address" it also asks for the name of the place ("Rented server"), or offers one that is there.
- **With a computer there** opens the invitation (2.2).
- **Apps that are in the list already** have *Where does it run?* in their form, on web and phone: at home, one of the
  places, or a new one. If such an app's address lies outside the home network, Vibe asks once by itself: "Does this app
  run in another place?" From then on its history is asked. Its settings, folder pairs and webhook stay as they are.
- An address on the internet with plain http is allowed as today, with a warning: "This address isn't encrypted. Your
  app's key can be read on the way. Use https, or a private network."

**Trouble with an address:** today's sentences for a wrong key, a wrong address, another kind of app and a redirect
stay. New are:

| State | What the page says |
|---|---|
| No answer, and the address is in a private network | "{address} doesn't answer. Is the private network switched on here and there? On a Windows server it also has to run while nobody is signed in." *How* |
| The address itself asks for a name and a password | "This address asks for a name and a password first." Two fields appear, and only then. They are kept and masked like the key and go to that address only |
| A sign-in page answers instead of the app | "A sign-in page stands in front of this app, and Vibe can't pass it. Use Vibe Worker there, or ask your provider for an address without it." |
| The certificate isn't valid | "The certificate of {address} isn't valid ({reason})." |

## 1.8 The guide **[shown]**

A new help article, *Apps in another place*, for administrators. It starts with a choice by situation (the table of
scenarios in everyday words), not by technique:

- **A private network:** Tailscale on both computers, on Windows with "Run unattended" and key expiry switched off for
  both; the address to type; how to check it. A server in Docker: what the container needs. WireGuard and VPN routers in
  three sentences.
- **A provider's address:** where such an address and the key are found; why https.
- **Files:** a sync program should use temporary names while copying (rclone and Syncthing do so by default;
  `--inplace`, robocopy and some FTP programs don't, and then Vibe has to look into each file); how long a mount
  remembers folders; a Windows service can't see drive letters that a person has connected.
- **When Vibe at home can't be opened from outside:** Tailscale Funnel (an account, no domain) first, then Cloudflare
  Tunnel (a domain of one's own), or a private network; what each can read along; how to let only the two paths for the
  helper through. Vibe's own pages for remote access and certificates come first.

The paragraphs on files and on reaching Vibe go out with the helper, since it needs them. The rest follows.

---

# Part 2. Vibe Worker passes on the apps (Windows)

## 2.1 What it is **[my call]**

The same program and setup as today. Nobody is asked what the computer should do: its first page looks for a server at
home as today, and has one line more below:

```
 Did you get a link from somebody?  [ Paste it here                         ]  [Connect]
```

The link says what it is for, so it gives the computer its duty. An installation has one server and, until part 4, one
duty. Already installed ones keep theirs. With "passes on apps" there is no hardware test, no FFmpeg at work, no speed
test, no entry on the lists for converting, and battery, "in use" and full screen don't matter. Setup suggests the
background service; as a tray app it says: "Vibe reaches your apps only while you are signed in to this computer." A PC
that sleeps can't pass on anything; the page says after how long it goes to sleep.

## 2.2 Inviting, step by step **[shown], details [my call]**

**1. In Vibe** (web or phone), *Add apps → In another place → With a computer there*:

```
 Connect another place
 Name of the place   [ Garage            ]
 1. Open this link on the computer there. It works once, until 5 January.
      https://vibe.example.com/connect#AB3…            [Copy]  [Share]
 2. Install Vibe Worker from that page and paste the link into it.
 3. Come back here and compare the code.
 Waiting for the computer…                                         [Withdraw]
```

The address is the Public URL if it is https, otherwise the https address at which the admin has Vibe open. If there is
neither: "Vibe needs an address that starts with https:// and can be opened from outside." with a field, and *How do I
get one?* Vibe tries the address itself and says what it finds, but lets you go on if only its own try fails: some
routers don't let a server reach its own outside address. The address belongs to the place from then on and can be
changed there.

**2. There, in a browser:** `/connect` is a small public page. It shows the steps, the download, and the link once more
to copy. It also says what Windows will say, as the help does today: "Windows may warn about an unknown publisher. Press
**More info**, then **Run anyway**." It is a page of its own, and names neither the server nor what is on it. What comes
after `#` stays in the browser and isn't in any proxy's log. Without it: "This link isn't complete. Copy it again in
Vibe."

**3. In Vibe Worker:** *Link → Code → Apps → Done*.

```
 Link                                         Code
 Paste the link from Vibe.                    4 0 7   1 9 2
 [ https://vibe.example.com/connect#AB3… ]    Somebody has to compare it in Vibe, under Media automation or
              [Connect]                       Overview, and press Approve there.
                                              You can leave this window open. It goes on by itself.
```

**4. In Vibe** (the page that waits, Overview, bell line and phone):

```
 "GARAGE-PC" wants to pass on apps from "Garage"
 From 203.0.113.7 (outside your home)          Invited by Anna, today 14:02
 Code   407 192
 Approve only if the computer there shows the same code.      [Approve]  [Decline]
```

**5. There, *Apps*:** Vibe Worker looks for the five on this computer at their usual ports.

```
 Which apps should Vibe use?
 [x] Radarr    on this computer, port 7878      [Use it]
 [x] Sonarr    on this computer, port 8989      Key [ ················ ]  [Check]
 [ ] Lidarr    not found                        [Type its address]
 [ + Add one on another computer here ]
 The keys stay on this computer.                                   [Continue]
```

*Use it* reads the port and key from the app's own settings file on this PC, after the press. If Vibe Worker may not
read that file, it asks for the key and says where it stands in the app (*Settings → General*). An app on another
computer there is added by its address in that network.

**6. Done, on both sides.** In Vibe the place appears with its apps (1.7), at once. Vibe takes the first quality profile
and root folder of each app, matches the folders (1.5), and asks only if that isn't clear.

**The status page there**, also for people who may only look:

```
 This computer passes on apps to "Vibe at home"              Connected
 Radarr 5.14      Works
 Sonarr 4.0.9   ! Sonarr doesn't accept the key any more.         [Change key]
 Last asked a few seconds ago · 0 films are converted here
 [Add app]  [Leave this server]
```

**In Vibe, the place** has: name, address, computer, version, since when it is connected, and at each app profile,
folder and tags, as for an app at home. An app's address and key are changed there, and the page says so: "To change
address or key, open Vibe Worker on GARAGE-PC." The phone shows the list, the states, Approve, the invitation with the
phone's own Share, and the apps' switches; the rest "in the web". Three things can be done with the place:

- ***Disconnect this computer.*** Only the computer goes, at once. Place, apps and all that was chosen stay, with "No
  computer is connected" and *Connect another computer*.
- ***Connect another computer instead*** makes an invitation for this place. Approving the new one ends the old one. An
  app of the same kind takes over the settings, folder pairs, known history, arrivals and waiting requests of the one
  before, by itself if there is only one of that kind, else by the same name, else Vibe asks.
- ***Remove the place.*** Its apps go from Vibe, after a question that says what that means (see "What goes into the
  database").

**An invitation**

- is made only by an administrator on a signed-in device. It lasts 3 days *(start)*, at most 5 are open at a time
  *(start)*. Vibe stores only its hash, so the link is shown once.
- contains the fingerprint of this server's key, so that Vibe Worker knows the right server from the first word on.
- says what it is for (`apps`).
- **lets a computer wait as long as it lasts itself**, and not only 10 minutes as at home: the two people are rarely at
  it together. When the line breaks Vibe Worker asks again by itself, with a new code, and as today at most 5 codes
  come about in 10 minutes. The bell rings once for each invited computer.
- **Two computers may ask with one link, no more.** Both are shown, each with its code: "This link was used by two
  computers. Compare the codes with care." *Approve* lets one in, declines the other and ends the invitation. *Decline*
  ends that one's request, and it can't ask again with this link. The link stays good for the right computer, and the
  page offers *Withdraw the invitation too*.

## 2.3 Every state and what it says **[my call]**

On the page there (the server's side says the matching half at the place, in *Needs attention*):

| State | What Vibe Worker says |
|---|---|
| Looking for the server | "Connecting to vibe.example.com…" |
| Waits for Approve | "Waiting for an administrator. You can leave this window open." and the code |
| Not reachable | "vibe.example.com doesn't answer. Is Vibe at home switched on, and is this computer online? It tries again by itself." |
| Name unknown | "There is no vibe.example.com. Has the address changed?" *Type the new address* |
| The right server, at an address that it doesn't know as its own | "Vibe answers, but doesn't know this address yet. An administrator has to enter it in Vibe, at the place \"Garage\"." |
| Certificate not valid | "The certificate of vibe.example.com isn't valid ({out of date / for another name / not from a known authority}). This connection needs a valid one. It has to be put right at the server." There is no way past it. If the clock of this PC is off by more than a day, it says that first |
| http typed | "The address must start with https://." |
| A page answers that isn't Vibe | "Something else answers at that address. If a sign-in page stands in front of Vibe (Cloudflare Access, Authelia), it must let `/api/v1/workers/away` through." |
| The line isn't let through | "Vibe answers, but what stands in front of it doesn't let the connection through. It must allow WebSockets." *How* |
| Invitation used, withdrawn or too old | "This invitation doesn't count any more. Make a new one in Vibe." One sentence for all three |
| Two others are asking with it already | "Two computers are asking with this link already. Look in Vibe which one is right." |
| Declined | "The request was declined. Make a new invitation in Vibe to try again." |
| The server is a different one | "Another Vibe server answers there than the one you connected to. Was it set up anew? Then leave it here and use a new invitation." |
| Disconnected or removed in Vibe | "Vibe doesn't know this computer any more." *Use a new invitation*. The apps stay entered |
| Another computer has the same pairing | "Another computer is connected with the same settings. Was this disk copied?" *Connect this one anew* |
| Vibe at home too old | "Vibe at home is too old for this. Update it to {version} or later." |
| Vibe Worker too old | "Vibe Worker brings itself up to date first." and the state of that |
| App doesn't answer | "Radarr doesn't answer at {address}. Is it running?" |
| Key wrong | "Radarr doesn't accept the key." *Change key* |
| Another app | "That is Sonarr, not Radarr." |
| App too old | "This version of Radarr is too old. Vibe needs {version} or later." |
| Vibe asks for far more than usual | "Vibe has added very many titles in the last hour. The rest waits." (2.6) |
| Everything works, nothing asked yet | "Connected. Vibe asks when it needs something." |

In Vibe, at the place and wherever its apps are used:

| State | What Vibe says |
|---|---|
| Away for less than 2 min *(start)* | Lists keep what they had, with its time |
| Away | "Garage isn't connected since 14:05. Is GARAGE-PC switched on and online?" |
| Left there | "Somebody disconnected Garage at GARAGE-PC." *Connect another computer* |
| Connected, one app isn't | "Radarr in Garage doesn't answer." / "Radarr in Garage needs its key again: open Vibe Worker on GARAGE-PC." |
| Helper too old for something | "GARAGE-PC is bringing itself up to date." or *Update*, as today |
| Answer too large | "Radarr's list is too large to pass on ({size})." The place stays connected |
| Folder unknown | The question from 1.5 |

## 2.4 How requests, queue, calendar, health and notices behave **[shown], details [my call]**

- **A request** whose app in another place can't be reached, by helper or address, waits and is sent when the app
  answers again, in the order of approval, a few at a time. Vibe first looks whether the title is there already, as it
  does today, so sending twice adds nothing twice. A request that was withdrawn meanwhile isn't sent. What the app
  itself refuses is *failed*, as today. For apps at home nothing changes.
  - **It waits for as long as the place exists.** Time alone never makes it *failed*. After 7 days administrators get
    one line.
  - **Each app that it goes to is kept apart,** since a request can go to two, the normal one and the 4K one. As soon as
    one has taken it, the request is `processing`, and the other half goes on waiting with its own sentence: "The 4K
    copy waits for Garage." It goes out even when the normal copy has arrived. While all of them wait the request stays
    `approved` and reads "Approved. It goes to Radarr in Garage when that is connected."
  - A waiting request can be declined, or get another app: *Send it to another app*.
- **Music and books** are looked up in Lidarr and Readarr themselves, already when somebody searches for them. So while
  their place is away nobody can search or ask for them, and nothing can be made up for later. People read "Music can't
  be searched just now. Try again later." (or "Books"), and never that it wasn't found. Administrators also read which
  place is away.
- **Choosing profile and folder** while approving: with the place away, the saved ones are used, and the page says so.
- **Queue, calendar, wanted** show all places in one list, with the place as a small label if there is more than one. A
  place that is away takes only its own lines out and has one sentence at the top; the calendar keeps what it knew last,
  with its time. People who aren't administrators see no places and no faults there.
- **Searching, monitoring, removing from the app:** the button says "Garage isn't connected just now"; these aren't kept
  for later, since whoever presses them is waiting for the answer.
- **"Also remove it from Radarr"** never deletes files, as today. In another place the text adds: "The file there
  stays."
- **Health:** one card for each app as today, in groups by place. Free disk space there is shown as the app gives it. No
  *Open* link.
- **Notices:** a place away for 30 min *(start)* gives administrators one line in the bell, which goes by itself when it
  is back. "Ready to watch" only as in 1.2 and 1.6.
- **After a break** Vibe asks the history of each app from the last known line and sends what waited. The *On its way*
  tab fills with what was imported meanwhile.

## 2.5 How it speaks **[my call]**

**Two doors.** `/api/v1/workers/away/pair` and `/api/v1/workers/away/link`, apart from `/workers/pair` and
`/workers/link`, whose rule "only from home" stays untouched. An older server answers 404: "Vibe at home is too old".
After the greeting the line is the same `serve` as today, with the same proofs, versions and update.

- The invitation travels in a header before the WebSocket is opened (`x-vibe-invitation`). Without a good one there is
  no line, and the answer is always the same. At `link` the header names the computer: one that isn't approved gets no
  line, and one that is has to prove its key in the greeting, as today.
- **The good case is looked at first.** A valid invitation or a known computer is never refused because of its address
  or of what others have tried. Behind a tunnel or a proxy all the world can have one address, so nobody is locked out
  by address. An invitation is too long to be guessed; whatever isn't good gets the same short answer, no line, and one
  entry in the log an hour.
- **Places of their own** in `gate.ts` *(start)*: 2 for each invitation, 3 for each approved computer, 20 approved
  computers in all. They aren't taken from those at home, and the other way round.
- **Through any proxy.** The rules for home about proxies, ports and home addresses don't hold at these doors:
  certificate, invitation, code and key carry the trust here. If Vibe can't tell the address, Approve says "through a
  proxy, its address isn't known" instead of a wrong one.
- The first message (`ask` or `link`) says which address was dialled (`dialled`), and it is part of what both sides
  sign. The server accepts the address of that place and its Public URL, compared by https, name and port, and no other.
  If it is another one, the helper says so (2.3).
- A sign of life every 5 s, given up after 30 s, then tried again after 1, 2, 5, 15, then every 60 s *(start)*, with a
  little chance in it.

**New messages.** Each side ignores what it doesn't know, as today.

| From | Message | What it says |
|---|---|---|
| Helper | `hello` with `duties: ['apps']` | What it does here. Missing means `films`, so today's helpers needn't say it |
| Helper | `apps` | Its apps, at the start and at each change: `id`, `kind`, `name`, `version`, `state` (`ok`, `unreachable`, `key`, `otherApp`, `tooOld`). Never an address or a key |
| Server | `app.ask` | `id`, `app`, `action`, `values`, `timeoutMs`, `ticket`, `proof` |
| Helper | `app.done` | `id`, and either the app's status, in how many pieces the answer was sent and its hash, or one word for the trouble: `unreachable`, `timeout`, `refused`, `tooLarge`, `limit`. And `proof` |
| Server | `app.stop` | Nobody waits for it any more |

**`proof`** is a signature with the key that each side has already, over the random numbers of this line, the `id` and
the content. So a service that ends https in between can read what passes, but can't change it or put in questions of
its own. It is in from the beginning, because helpers of part 3 are updated late.

**The answer** goes by `PUT /api/v1/workers/away/answer/<id>/<piece>` with the ticket in its header. It is packed with
gzip and sent in pieces of at most 900 KB *(start)*, because many proxies refuse more than 1 MB unless they are set up
for it. 32 MB packed and 64 MB unpacked is the most; both are checked while reading. **The ticket is of a new kind:**
good for one question, and there for each piece once. It doesn't count among the four that a computer can have open
today. It lasts 60 s, which begin anew with each piece that arrives, 5 minutes at the longest *(start)*, and ends with
`app.done`, with `app.stop` or with the line.

At most 4 questions run for each helper at a time; the others wait their turn, pages that somebody looks at before the
minute's questions. These addresses don't count in the general limit of `rateLimit.ts`, as those of a helper at work
don't today: a page that asks five apps must not use up what is meant for people who sign in from the same house.

**If the line breaks** while a question runs, it ends at once with `place_away`. Reading is asked again once. A write
isn't repeated by the line; the request logic looks first and then decides.

**In the server.** What Vibe asks of an app becomes a list of **actions**: "the newest imports, page 2", "this film",
"add this film with that profile". Each is one function that builds the question to the app and cuts its answer down.
For a direct app it runs on the server and ends in `arrFetch`; for a passed-on one the same function runs at the helper.
Data and errors come back the same either way. That touches about 45 places which call `arrFetch` today, and these that
go by an app's address or key and would leave passed-on apps out:

- `enabledInstances`, `instanceRef` and the links in `findInArr`. All apps, direct and passed-on, come from one function
  (`allInstances`).
- *Server settings → Requests* on the web and the phone, which read `settings.arr` themselves. They get a new list of
  all apps without keys.

The cache and all above stay. An answer from a helper is read with the same care as any foreign input: its type, its
size, and never as HTML.

## 2.6 What the helper passes on, and nothing else **[shown], the list [my call]**

The server names an action and a few values: a number, a search text, a page, a date. It never sends an address, a query
or a message for the app. The helper checks each value by its rule, builds the question itself and refuses whatever
isn't on its list. Redirects aren't followed. The app's address comes only from the helper's own settings.

| | Passed on |
|---|---|
| Reading | status, health, disk space; queue, calendar, wanted; the history of imports; one title, file, album or book by its number or its TMDB, TVDB or MusicBrainz number (an artist in Vibe's library has that as `musicbrainzArtist`); the list of titles with number, name and folder; search for a title to add; quality, metadata and language profiles, root folders, tags |
| What comes back | Only the fields that Vibe uses. Of a line of the history that is path, file number, size, date and title, and only for imports: lines of other kinds can hold addresses with other services' keys |
| Adding a title | The title's number and what was chosen for it. The helper looks the title up in the app and builds the rest. The root folder must be one of the app's own, and the app makes its own folder name |
| Changing a title | Only whether it, a season, an album or a book is monitored. The helper reads the title from the app, changes that one thing and sends it back |
| Searching | The searches that Vibe's buttons use, by name and number; Bazarr's search for missing subtitles |
| Removing a title from the app | Of a movie or series, always with `deleteFiles=false` and `addImportExclusion=false`, which the helper sets itself |
| Never | deleting files; the app's settings, notices, indexers, download programs, users, logs, backups, updates, restarts; any other address in that network; files and folders of that computer |

**A limit at the helper itself:** 60 titles added and 120 searches in an hour *(start)*. Above that it answers `limit`,
its page says so, and the server keeps the rest waiting. So neither a fault in Vibe nor a server in the wrong hands can
fill the disk there in one go.

What such a server could still do in the other place is said in the help: read the lists and folder names there, add
titles and start searches within that limit, take titles off an app's list. It can't delete files, read keys or reach
anything else.

## 2.7 Trust and safety **[my call]**

| Risk | Rule |
|---|---|
| A stranger finds the address | Without an invitation no line opens, and the answer doesn't say whether one exists. Whatever strangers try takes no place from a helper or an invited computer |
| Somebody else gets the link | It only lets them ask. Their code doesn't match the one on the right computer, and the admin sees that two have asked |
| Something in between | Valid certificate always. Both sides prove their keys and sign the address, each question and each answer. A service that ends https itself (Cloudflare, a company's proxy) can read titles and lists, never the apps' keys, and can't change a question or an answer; the help says so |
| The server's database gets into other hands | It has no key and no address of those apps |
| The helper's PC gets into other hands | *Disconnect this computer* in Vibe ends it at once. That computer can say wrong things about its own apps, no more: it gets no user, no library list, no film, and a path that it names is only text (1.1) |
| A flood of answers or files | Limits above. A helper can only answer what it was asked, and each app can have at most 5,000 files on their way *(start)* |
| Another program uses an API key | It can't invite, approve, disconnect, remove, or see an invitation. Nothing changes for what it may ask of apps and requests today |
| Logs and reports | No key, no invitation, no full path in the helper's log below *debug*. "Copy report" leaves them out |

Activity has a line for: invited, withdrawn, asked, approved, declined, disconnected, removed, app added or taken away
there, place away and back (over 30 min).

## 2.8 Old and new together **[my call]**

| Meeting | What happens |
|---|---|
| New Vibe Worker, old server at home | The away doors answer 404: "Vibe at home is too old" |
| Vibe Worker of 1.0.69, new server | Works as today. It can't be used for apps; the download on `/connect` is always the new one |
| Server updates first | The helper follows by itself, as today. During its restart the place is away for a minute, which nobody is told |
| Server goes back to an older version | The tables stay and are ignored; places and their apps are gone from the page until it is new again. Their computers don't appear among the helpers that convert films, because they have a record of their own. The helper waits and says "too old". Titles kept as missing go at the next scan, as that version does it |
| An old web page or phone app saves the list of apps | It has only the direct ones. What it doesn't name (place, own message token, name and password) is kept. Passed-on apps can't be lost by it |
| An old phone app shows lists with passed-on apps | They have an empty `url`. To be tried with the last three app versions; if one stumbles, the server leaves out the *Open* address in another way |

---

# Part 3. The same on Linux, a NAS and in Docker **[shown] as a goal, the rest [my call]**

- **Docker and NAS:** Vibe's own image, started as `vibe worker --apps`, with one folder for its settings. No ports have
  to be open to the internet. Ready examples for Compose, Synology, QNAP and Unraid.
- **Linux:** a portable program in the user's own folder, started by the user, no administrator rights, with a `systemd
  --user` example. This is the way for a rented server.
- **The same page** as on Windows, for Docker and NAS. In a container it can't listen only on the computer itself, so it
  is opened with a one-time key that stands in the program's log, and changing anything needs it.
- **Without a page,** for a rented server above all: `vibe worker --apps --invite <link>` asks in the terminal: the
  code, then app by app. Keys can also come from the environment or files, as containers do it.
- **Some providers don't allow programs of one's own.** The guide then leads to their https address (part 1).
- The apps in the same Docker network are reached by their container names. Looking for them tries those names too.
- Updates: a container is updated by its owner. So a helper may be older than the server for months, and the server asks
  only for what its version knows (`hello` names the version of the list in 2.6).

# Part 4. Helpers elsewhere convert films too **[my call], needs the owner's yes**

Since 2027-01-01 the rule is that only computers at home convert. This part would replace it:

- A computer elsewhere gets the duty `films` only by a yes of its own from an administrator, at Approve or later:
  "GARAGE-PC may also convert films. It then reads whole films over the internet." Having the duty `apps` never includes
  it.
- The line is tested in both directions before the first film and again regularly. Unknown speed: no film. A film is
  given only if the line carries it with room to spare.
- A limit for the home's upload, asked for once, with a suggestion from the test. Viewers on the way come first.
- Last in the choice: only when nobody at home does it comfortably. Live TV and the rest stay on the server, as today.
- https as in part 2, with films through a tunnel service refused or warned about where its terms or limits stand
  against it.
- A helper reads only the films that it was given, with a ticket each, as at home.

---

# What must be right from the beginning **[my call]**

| Name | Why now |
|---|---|
| `duties` in `hello`, and the same list in the record of an approved computer | Part 4 adds `films` to it without a second pairing |
| `from: 'home' \| 'away'` with each computer, and a record of its own for those from elsewhere | So a computer elsewhere can never be taken for a helper at home, by an older server neither. Every place that gives out films asks for `films` **and** home, from part 2 on |
| `/workers/away/…` with the same `serve` behind it | Parts 3 and 4 use the same doors |
| Ticket purposes: a ticket belongs to a computer, a purpose and a number | Part 4 adds films |
| The place as a thing of its own, apart from the computer, and ids of the server's own for its apps | One place can change its PC, have a helper and direct apps, or several helpers |
| Actions with values instead of addresses, the list with a version number | Part 3's helpers update late, and what they once pass on they pass on for months |
| `proof` in `app.ask` and `app.done`, `dialled` in `ask` and `link` | A helper that doesn't ask for them from the start can't be made to later |
| The link says what it is for (`apps`) | Part 4 can invite for `films`, on the same page |
| The page's program doesn't assume Windows, nor 127.0.0.1 as the only way | Part 3 |

# What goes into the database **[my call]**

Only added. Names may still change, the division shouldn't.

| Where | What |
|---|---|
| `arr_places` | `id`, `name`, `address` (at which its helper calls), `created_at`. "At home" has no row |
| `arr_passed_on` | Apps of helpers: `id` (the server's own, stays when the computer is replaced), `place_id`, `computer_id` and `app_id` (the helper's own), `kind`, `name`, `version`, `state`, `options` (profile, folder, tags, 4K, enabled, mappings: the fields of today's instance without address and key) |
| `settings.arr[]` | Direct apps as today, with `placeId`, a token of its own, and a name and password if its address asks for them. A list that leaves these out keeps them |
| `settings.arrDefaults` | For each kind the app that requests go to. Apart from the list, for the same reason |
| `arr_history` | For each app: number, date and file number of the newest known line; while a gap is read, where it began and how far it has come; how often the app was begun anew; last asked, last answered, trouble |
| `arr_arrivals` | One line for each file: app, how often begun anew, file number (without one the path), record number, title and its numbers, season and episodes, path there, path here, library, size, what lay at that path before, imported, learnt, days counted, state, last and next look, ended. Unique by the first three. Ended ones go after 30 days; until then they only keep a file from being announced twice |
| `arr_invitations` | `id`, hash, `place_id`, for what, address, who, until, state |
| `media.missing_since`, `media.missing_counted` | Since when it is missing, and how much of the 7 days has counted |
| `libraries` | For each folder the mark "filled from another place": `auto`, `on` or `off`. `off` by hand stays off |
| `media_requests.sent_to` | For each app that it goes to: waiting, sent or refused, since when, and the title's number there |
| `kv awayComputers` | The approved computers from elsewhere, in the form of `approvedComputers`, with `duties`, `from`, `placeId`. `approvedComputers` itself stays as it is |
| At the helper | In its closed database: the server, its apps with address and key |

Backups of the server contain all of this, and so no key of a passed-on app. A server that is restored on another
computer keeps its places, if its own key came with it, as today.

Removing a place asks first: "3 apps go from Vibe. Nothing is changed in the apps, and nothing is deleted. 2 files on
their way are still looked for, 1 request that waits will be *failed*. Titles whose file is missing go after 7 days."

# Texts, help and records **[my call]**

- All texts in the five languages (en, es, fr, it, ro): server, web, phone, Vibe Worker's page and setup. The words are
  the same everywhere: "place", "on its way", "pass on". Not: relay, proxy, webhook, instance on new pages.
- New help: *Apps in another place* (1.8, grows from release to release). Changed: *Requests, \*arr apps, Downloads and
  notifications*, *Let other computers help* (the two duties), *Libraries*, *Storage*, *Network & HTTPS*, *Missing
  titles*, and *What's new*; each in the five languages.
- `API.md`, `DEPLOY.md` (WebSockets, sizes, which address a sign-in page or a tunnel has to let through),
  `REMOTE_TRANSCODING.md` (the messages), `CODEMAP.md`, and decisions for: own doors, the history as memory,
  `missing_since` and its days, when a file is whole, actions instead of addresses, valid certificate without exception.

# How it is proven **[my call]**

**Here, on Linux, in the normal tests**

- The pretend apps of `arr.test.ts` run twice, directly and through a helper, with the same expectations. This is the
  proof that nothing above the actions notices.
- Every action in 2.6, and for each a list of values that must be refused: a foreign root folder, a number that is text,
  another kind of history line, `deleteFiles`. Nothing but the named fields comes back. The limit at the helper.
- **Whole files,** with real ones of each format: cut at 60 % and left for two hours, no title and no notice; the full
  size reserved and filled from both ends; zeros only at the end; larger and smaller but whole; without a word of its
  own while the app can't be asked; the PC and the sync gone at the same moment.
- History: two weeks away with 5,000 lines; more than 10 and more than 100 new lines; a break and a restart in the
  middle of the gap; a restored app, with a lower and with a higher number; the last known line deleted; two episodes in
  one file; answers without size or file number; clocks that differ. Answers are cut from the official sources of old
  and new versions.
- Arrivals with real files and a clock of the test's own: renamed, never, a season in pieces, a folder that goes away,
  an upgrade with the old file gone first, **an upgrade with the same name whose file comes an hour later**.
- Apps at home: the scan comes 10 s after the message, as before, and nothing is later than today.
- Missing and back: watched marks, lists and positions before and after; back with half its size; **two weeks away with
  an upgrade half done**. A request for a season whose files are missing isn't *available*. The test that lists all
  readers of `media` and `items`.
- Windows paths on Linux: drives, shares, case, both slashes. Paths with `..`, links, device names and foreign shares,
  for which the disk isn't touched.
- Invitation: used twice, too old, withdrawn, guessed, two at once and the wrong one declined, asked again after a day.
  **Everything from one address, a thousand bad tries, and the helper, the invited computer and one at home still
  join.** That the address of a helper elsewhere at the home doors is refused as today. That no way of giving out films
  takes a computer from elsewhere.
- A real https server with good, out-of-date, foreign and self-made certificates, on port 443 and another one. Nginx and
  Caddy in front, with their preset sizes and limits; a proxy that Vibe doesn't know; only the two paths let through.
  One in between that changes a question and an answer.
- A request approved while away, sent after, once; one app there and the 4K one away; after two weeks. Breaks at each
  point of a question. A computer replaced, and the app's settings, arrivals and requests go on.
- Every state in 2.3 as a page in the five languages, in the web, on the phone and there, with the longest of the five
  texts and at 200 % type size.

**On GitHub's Windows** (`worker-app.yml`): install with the second duty, as a service and in the tray; find and read a
pretend app's settings file with the rights that the service really has; real Radarr and Sonarr in their current
versions, installed there: add a title, read the history of a real import, and size and path by number; a library on a
drive made with `subst` and on a share; update from 1.0.69 with its pairing at home kept; uninstall.

**What only the owner's place can show:** the way through their real https entrance; which program or drive brings the
films and whether it behaves as assumed (names while copying, delay, what disappears during an upgrade, whether
something deleted there goes at home too); whether the service may read the apps' settings files there; a night with the
PC's sleep and updates; how large their lists are. The design doesn't depend on the answers, but its starting values
may. So the second release is tried there as a pre-release, with a short list of things to look at, before it is
released for all. Two other homes should try a private network and a mounted cloud drive.

# Sizes, and a sensible order **[my call], the owner's case first [owner]**

S, M and L compare the steps with each other. Each step ends with working tests and can be merged by itself.

| Step | What | Size | Needs |
|---|---|---|---|
| **1a** | One function for folders; whole drives, shares, case; paths are text (1.1) | S | – |
| **1b** | When a file is whole, in marked folders (1.2) | M | 1a |
| **1c** | `missing_since`, the mark by hand, all readers, the title's page (1.3) | L | 1a, 1b |
| **1d** | Own message address, default for requests, `sent_to`, Bazarr (1.4) | M | – |
| *Release 1: the repairs* | | | |
| **2a** | Places, the grouped list, *Add apps*, *Where does it run?* (1.7) | M | 1d |
| **2b** | History, arrivals, the tab, notices (1.6) | L | 1b, 1c, 2a |
| **2c** | Matching folders by itself, the mark by itself (1.5, 1.3) | M | 2b |
| **2d** | Actions for all questions to the apps, the same at the helper; answers in pieces, proof, limits; tests through a helper in one process (2.5, 2.6) | L | 2a |
| **2e** | Doors, invitation, `/connect`, approving, records (2.2, 2.5, 2.7) | L | – |
| **2f** | Vibe Worker: the link, pages, finding apps, states (2.1 to 2.3) | L | 2d, 2e |
| **2g** | Place on the web and phone, replacing its computer, waiting requests, notices (2.4) | M | 2d, 2e |
| **2h** | Windows trial, texts and help, then the owner's place | M | all |
| *Release 2: the owner's apps* | | | |
| **3** | Help with direct addresses: trouble sentences, name and password, the whole guide (1.7, 1.8) | S | 2a |
| *Release 3* | | | |
| **4** | Docker, NAS, portable Linux, terminal (part 3) | M | release 2 |
| *Release 4* | | | |
| **5** | Films elsewhere (part 4) | L | release 2, the owner's yes |

**What the owner gets, and when.** Release 1 protects the folders that their sync fills: no half films, no lost marks,
folders that match. Their apps come into Vibe with release 2. **What homes with a private network get:** an app at a
direct address works already today; with release 2 Vibe also follows its files, and release 3 makes adding it easier.
They wait a little, so that the owner's case comes first.

If release 2 takes too long, 2a to 2c can go out before it. They work for direct apps by themselves.

# Left to the builder

- How the two shared conditions for missing files are built (a view, a helper function, a column in the index), and what
  they cost in a library of 100,000 files.
- How each format says its length, and which say nothing (an MKV that was written without one, an MP4 in fragments, a
  recording). What looking into a file costs on a mounted cloud drive, where it is a small download, and whether fewer
  places do there. Whether one empty place among the 16 happens in whole films.
- The exact form of the invitation and its header; the name `/connect`, if it clashes with a page or proxy rule.
- Whether the history of an app at home without a webhook is asked as well. Nothing stands against it, once it works for
  the others.
- How the pieces of an answer are put together (memory or a temporary file) within the limits.
- All *(start)* values, after measuring. The order of looks for hundreds of files at once.
- Sonarr 3: whether its history gives the size. The design doesn't rely on it.
- Icons, the exact place of *Requests go here*, and the phone's layout, within the sketches.

# Open for the owner

1. Part 4 lets computers in another place convert films, which changes your rule of 2027-01-01. Should it be built at
   all? Parts 1 to 3 don't need the answer.
