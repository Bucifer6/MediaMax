Vibe for macOS
==============
Version @VERSION@

  vibe          the server (a single executable; Node.js is built in)
  web/          the web app it serves (keep it next to the executable)
  install.sh    installs Vibe in ~/Applications/Vibe and starts it in the background at sign-in
  LICENSE       Vibe licence (MIT)

Needs macOS 13 or newer. Builds: macos-arm64 for Apple Silicon (M1 and later), macos-x64 for Intel Macs.
Full guide (Docker, upgrades, backups): https://github.com/Bucifer6/MediaMax/blob/main/docs/INSTALL.md


1. FFmpeg
---------
Vibe uses FFmpeg to convert video, make thumbnails and record live TV. Install Homebrew (https://brew.sh), then:

  brew install ffmpeg

Homebrew's FFmpeg includes VideoToolbox, so Vibe can use the Mac's hardware video encoder
(Admin -> Transcoding -> Detect hardware).


2. Install
----------
In Terminal, in this folder:

  ./install.sh

Then open http://localhost:8484 and follow the setup wizard. Other devices at home use
http://<this Mac's name>.local:8484. Data is stored in ~/Library/Application Support/Vibe
(set VIBE_DATA to choose another folder).

  Logs:        ~/Library/Logs/Vibe/vibe.log (and Admin -> Activity & logs)
  Stop:        launchctl bootout gui/$(id -u)/uk.vibems.server
  Start:       launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/uk.vibems.server.plist
  Other port:  VIBE_PORT=9000 ./install.sh
  Remove:      ./install.sh --uninstall (your library and settings are kept)

Try it without installing: ./vibe (stop with Ctrl+C).


Media folders and permissions
-----------------------------
macOS asks before an app reads Desktop, Documents, Downloads, external drives and network volumes. If a library
stays empty, open System Settings -> Privacy & Security -> Full Disk Access, press +, and add
~/Applications/Vibe/vibe (Cmd+Shift+G to type the path). Then restart Vibe (Stop, Start above).

The Mac must stay awake to serve your library: System Settings -> Energy -> "Prevent automatic sleeping when the
display is off". Vibe runs while you are signed in; to have it start after a power cut, turn on automatic sign-in
for this account.


"vibe" can't be opened because Apple cannot check it
-----------------------------------------------------
This build isn't notarised yet. install.sh clears the download quarantine for you. To run ./vibe directly instead:

  xattr -dr com.apple.quarantine .


Upgrade
-------
Download the new vibe-<version>-macos-<arch>.tar.gz, extract it and run ./install.sh from the new folder.
