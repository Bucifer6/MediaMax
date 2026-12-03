---
title: Lire sur des TV, enceintes, Chromecast et AirPlay
summary: Envoyer une vidéo ou un morceau depuis votre téléphone ou votre navigateur vers une TV, un Chromecast, un appareil AirPlay, une enceinte Sonos ou un boîtier Kodi.
section: watching
audience: everyone
keywords: caster, diffuser, cast, chromecast, google cast, airplay, apple tv, dlna, upnp, sonos, kodi, lire sur, play to, play on, tv, enceinte, télécommande
related: watch-together, apps-and-devices, music
order: 6
---

Le bouton **Lire sur** (l’icône de diffusion dans le lecteur, le lecteur de musique et sur les pages des titres) liste les appareils vers lesquels vous pouvez envoyer :

| Appareil | Remarques |
|---|---|
| **Google Cast** (Chromecast, Google TV, enceintes Nest) | Chrome et Edge sur ordinateur, et les applications Android et iOS. |
| **AirPlay** (Apple TV, enceintes et TV AirPlay) | Safari sur Mac, iPhone ou iPad, et l’application iOS. |
| **TV, amplis AV et autres lecteurs DLNA** | Détectés sur votre réseau domestique par le serveur. |
| **Sonos** | Musique uniquement. Les albums et les playlists vont dans la file d’attente Sonos. |
| **Kodi** | Kodi doit autoriser le contrôle à distance via HTTP. |

## Envoyer quelque chose {#sending-something}

1. Lancez la lecture, ou ouvrez le titre.
2. Appuyez sur **Lire sur** et choisissez un appareil.
3. Votre téléphone ou votre navigateur devient la télécommande : pause, avance ou retour, volume ou arrêt. La progression est enregistrée comme d’habitude.

Pour arrêter, appuyez de nouveau sur **Lire sur** et déconnectez-vous, ou appuyez sur stop dans la barre en bas de l’écran.

## Vous ne voyez pas votre appareil ? {#can-t-see-your-device}

- L’appareil et le serveur doivent être sur le même réseau domestique. Les appareils sur un Wi-Fi invité ou un autre VLAN ne sont généralement pas détectés.
- Google Cast n’apparaît que dans les navigateurs qui le prennent en charge (Chrome, Edge) et dans les applications.
- AirPlay n’apparaît que dans Safari et l’application iOS.
- Les TV, Sonos et Kodi sont détectés par le serveur, pas par votre téléphone. S’ils n’apparaissent jamais, demandez à votre administrateur de vérifier **Administration → Lire sur des appareils**.

## Qualité {#quality}

L’appareil reçoit le fichier d’origine lorsqu’il peut le lire. Sinon, le serveur le convertit dans un format que presque tous les appareils comprennent.
