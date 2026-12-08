# Vibe apps: privacy policy

The published privacy policy is at **https://vibems.uk/privacy/**. Its source is
[`website/_src/pages/privacy.html`](../website/_src/pages/privacy.html); edit it there and run
`python3 website/_src/build.py` (see [`website/README.md`](../website/README.md)).

Keep it in step with the app: if the app gains a permission, an SDK or a direct request to anyone other than
the user's own server, update the policy and the stores' privacy forms (App Store "App Privacy", Google Play
"Data safety") in the same change.

Outside services a server uses (metadata, artwork, lyrics, song recognition) are contacted by the server, not the app,
and carry no personal data. Song recognition sends only song identities: sound fingerprints, MusicBrainz ids, artist and
title, never history, likes or user ids (details in [METADATA.md](METADATA.md#privacy-and-network-use)).
