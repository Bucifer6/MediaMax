---
name: release-ios
description: Ship the Vibe iPhone/iPad app to TestFlight by running the GitHub "TestFlight (iPhone / iPad)" workflow. Use when asked to release, publish, upload or rebuild the iOS app for TestFlight or internal testing.
---

# Release the iOS app to TestFlight

The upload runs on GitHub (`.github/workflows/testflight.yml`), so it works from any machine or session with `gh`
signed in to an account that can run workflows on `Bucifer6/MediaMax`. No local Xcode is needed.

1. Pick what to build: a release tag (`vX.Y.Z`) or `main`; the workflow refuses anything else. By default it builds
   the newest `v*` tag:
   `git ls-remote --tags --sort=-v:refname https://github.com/Bucifer6/MediaMax 'v*' | head -1`
   App Store Connect rejects a build number it already has, and the build number comes from the version, so a version
   that was already uploaded needs a newer release first.
2. Start it (CarPlay is on unless the user says otherwise):
   `gh workflow run testflight.yml -R Bucifer6/MediaMax [-f ref=vX.Y.Z] [-f carplay=false]`
3. Find the run and wait for it, in the background (it takes 20-40 minutes):
   `gh run list -R Bucifer6/MediaMax -w testflight.yml -L1` then `gh run watch -R Bucifer6/MediaMax <id> --exit-status`
4. Report the result. On failure, read `gh run view <id> --log-failed -R Bucifer6/MediaMax`. Common causes:
   * "Missing in the 'testflight' environment": the one-time setup in `apps/mobile/README.md` ("TestFlight from GitHub") is not done.
   * "Entitlement com.apple.developer.carplay-audio not found": the App ID lacks the CarPlay capability. The user enables it
     in Certificates, Identifiers & Profiles, or you run again with `-f carplay=false`.
   * A duplicate build number: that version is already in App Store Connect.
5. Tell the user the build appears in TestFlight after Apple processes it (10-30 minutes), and that they add it to their
   internal testing group there.

The repository is public. Never ask for or handle the App Store Connect key yourself (the user adds it as an
environment secret on GitHub), and never paste run logs, team ids or signing details into issues, pull requests or
commits. If the run waits for approval, tell the user to approve it in the GitHub app.
