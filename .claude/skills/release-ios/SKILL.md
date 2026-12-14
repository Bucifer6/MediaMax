---
name: release-ios
description: Ship the Vibe iPhone/iPad app to TestFlight by running apps/mobile/scripts/release-ios.sh on the maintainer's Mac. Use when asked to release, publish, upload or rebuild the iOS app for TestFlight or internal testing.
---

# Release the iOS app to TestFlight

Releases are built and signed on the maintainer's own Mac with the Apple ID signed in to Xcode. Nothing runs on
GitHub and no Apple credentials are stored anywhere else, so this only works in a session on that Mac (directly, or
from a phone through Remote Control). If you are on another machine or in the cloud, say so and stop.

1. Check the setup: `apps/mobile/release-ios.local.env` must exist (git-ignored; it holds the team id, the App Store
   Connect bundle id and whether Siri is on). If it is missing, ask the user for the values, using
   `apps/mobile/release-ios.local.env.example` as the template. Never commit it.
2. Pick what to build. By default the script builds the newest `v*` tag on main, and it uploads only a commit that is
   on main (`--no-upload` builds any ref). To see that tag, run the script's own commands:
   `git fetch --tags origin '+refs/heads/*:refs/remotes/origin/*' && git -c versionsort.suffix=- tag --list 'v*' --merged refs/remotes/origin/main --sort=-v:refname | head -1`
   App Store Connect rejects a build number it already has, and the build number comes from the version, so a version
   that was already uploaded needs a newer release first. Ask the user if it is unclear which version they mean.
3. Run it in the background (it takes 10-30 minutes):
   `apps/mobile/scripts/release-ios.sh [vX.Y.Z] [--no-carplay] [--siri|--no-siri] [--no-upload]`
   Use `--no-upload` for a dry run that archives and exports without uploading.
4. Report the last lines it prints. On failure, it names the cause and the log folder
   (`~/Library/Logs/vibe-release-ios/…`); common causes:
   * "has no CarPlay capability" / "has no SiriKit capability": the App ID lacks it. The user enables it in
     Certificates, Identifiers & Profiles, or you rerun with `--no-carplay` / `--no-siri` if they agree.
   * "already in App Store Connect": that version was uploaded before.
   * "is not on main": the ref is a tag or branch that main does not contain. Release from main, or use `--no-upload`
     for a test build. "This checkout is shallow": run `git fetch --unshallow origin` first.
     "git fetch from origin failed": offline, or a local tag differs from origin's (`git fetch --tags origin` names it).
   * Signing errors about the account: the user must be signed in to Xcode (Xcode > Settings > Accounts).
5. Tell the user the build appears in TestFlight after Apple processes it (10-30 minutes) and that they add it to their
   internal testing group there.

The repository is public: never paste logs, team ids, bundle ids from the local settings file or signing details into
commits, issues or pull requests.
