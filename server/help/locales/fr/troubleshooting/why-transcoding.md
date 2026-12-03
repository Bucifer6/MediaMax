---
title: Pourquoi y a-t-il un transcodage ?
summary: Ce que signifient lecture directe, remux et transcodage, et chaque raison affichée sur la ligne « Raison » du lecteur.
section: troubleshooting
audience: everyone
keywords: transcodage, transcoder, transcode, transcoding, remux, lecture directe, direct play, direct stream, flux direct, pourquoi, raison, statistiques pour les geeks, stats for nerds, non pris en charge, codec, conteneur, débit, tone mapping, hdr, dolby vision, audio, cpu, processeur, qualité
related: streaming-quality, hdr-dolby-vision, audio, admin-transcoding
order: 1
---

Appuyez sur <kbd>I</kbd> dans le lecteur (ou **Infos** / **Bleu** sur une télécommande de TV) pour ouvrir *Statistiques pour les geeks*. La ligne **Lecture** indique comment la vidéo vous parvient, et la ligne **Raison** en donne les raisons. Chaque raison renvoie à son explication ci-dessous.

## Lecture directe, remux et transcodage {#methods}

| Méthode | Ce qui se passe | Qualité | Charge du serveur |
|---|---|---|---|
| **Lecture directe** | Votre appareil lit le fichier d’origine. | Originale | Aucune |
| **Flux direct (remux)** | La vidéo est copiée dans un format accepté par votre appareil ; parfois, seul l’audio est converti. | Image d’origine | Très faible |
| **Transcodage** | Le serveur convertit la vidéo. | Peut être inférieure | Élevée (sauf si le serveur a un GPU) |

Un remux n’a rien d’inquiétant. Un transcodage est normal pour les appareils anciens et les connexions lentes, mais s’il se produit souvent, les conseils ci-dessous peuvent aider.

## Codec vidéo non pris en charge {#video-codec}

*"video codec hevc not supported"* (ou `av1`, `vc1`, `mpeg2video`…) : votre appareil ou navigateur ne sait pas décoder ce type de vidéo, donc le serveur la convertit en H.264.

- Chrome et Firefox ne peuvent pas lire le HEVC (H.265) sur certains ordinateurs. Essayez le navigateur Edge ou Safari, ou l’application pour téléphone ou TV.
- Les TV et clés de streaming anciennes ne lisent souvent pas l’AV1.

## Vidéo 10 bits non prise en charge {#ten-bit}

*"10-bit hevc not supported"* : l’appareil lit la vidéo 8 bits normale de ce type, mais pas la version 10 bits (fréquente en HDR et dans les animes). Le serveur la convertit en 8 bits.

## Résolution trop élevée {#resolution}

*"resolution exceeds 1080p"* (ou une largeur comme *"resolution exceeds 1920"*) : la vidéo est plus grande que ce que votre appareil ou votre écran prend en charge, par exemple de la 4K sur une TV 1080p, donc elle est réduite.

## Le HDR nécessite un tone mapping {#hdr-tone-mapping}

*"HDR10 needs tone-mapping for this SDR device"*, *"HLG needs tone-mapping…"*, *"Dolby Vision profile 5 needs tone-mapping…"* ou *"…has no HDR10 fallback layer; tone-mapping"* : la vidéo est en HDR mais votre écran (ou navigateur) ne peut pas afficher le HDR, donc le serveur convertit les couleurs en SDR. Sans cela, l’image paraîtrait grise et délavée. Voir [Le HDR et le Dolby Vision expliqués](help:hdr-dolby-vision).

## Dolby Vision remuxé en HDR10 {#dolby-vision-dual-layer}

*"Dolby Vision profile 7 (dual-layer) remuxed to its HDR10 base layer"* : un fichier de type Blu-ray UHD dont les couches Dolby Vision supplémentaires perturbent la plupart des lecteurs. Le serveur les retire sans réencoder, et vous obtenez un HDR10 propre en pleine qualité.

## Le Dolby Vision ne peut pas être remuxé {#dolby-vision-ffmpeg}

*"Dolby Vision 8 can't be remuxed with its Dolby Vision signalling by this FFmpeg"* : votre appareil prend en charge le Dolby Vision, mais le ffmpeg du serveur est trop ancien pour le transmettre. Vous obtenez la version HDR10 (ou une version avec tone mapping). Administrateurs : mettez à jour ffmpeg (l’image Docker et les versions publiées en incluent un qui convient).

## Format audio non pris en charge {#audio-format}

*"audio codec dts not supported"*, *"TrueHD Atmos → E-AC-3 5.1: device can't play TrueHD"*, *"DTS-HD MA → DTS core: device plays DTS but not DTS-HD"* : l’appareil ne sait pas lire ce format audio, donc seul l’audio est converti. L’image est en général copiée telle quelle (un remux). Le Dolby Atmos et le DTS:X deviennent un son surround ordinaire.

## Traitement audio demandé {#audio-processing}

*"… : audio processing requested"* : vous avez activé **Mode nuit**, **Renfort des dialogues**, **Normaliser le volume** ou un décalage de synchro labiale négatif, et cet appareil ne peut les obtenir que du serveur. Seul l’audio est réencodé. Désactivez-les dans **Paramètres → Lecture → Audio** pour retrouver le son d’origine.

*"… : transcoding requested"* signifie qu’un transcodage a été demandé (par exemple **Essayer une qualité inférieure** après une erreur), donc l’audio est converti en même temps que la vidéo.

## Conteneur non pris en charge {#container}

*"container mkv not supported"* (ou `avi`, `ts`…) : l’appareil ne sait pas ouvrir ce type de fichier, mais peut lire son contenu. Le serveur le réempaquette (remux) sans toucher à l’image.

## Débit trop élevé {#bitrate}

*"bitrate 45000k exceeds 8000k"* : le fichier demande plus de bande passante que ne le permettent votre réglage de qualité, votre connexion ou la limite à distance du serveur. Choisissez **Original** dans le menu de qualité si votre connexion le supporte, ou voir [Mise en mémoire tampon et lecture lente](help:buffering).

## Piste audio autre que celle par défaut {#audio-track}

*"non-default audio track selected"* : vous avez choisi une piste audio autre que celle par défaut du fichier, et ce lecteur ne peut pas changer de piste dans le fichier d’origine, donc le serveur le réempaquette avec la piste choisie.

## Transcodage non autorisé {#transcoding-not-permitted}

*"transcoding not permitted"* : le transcodage est désactivé pour votre compte ou pour tout le serveur, donc le fichier d’origine est envoyé quand même, même si votre appareil risque de ne pas le lire. S’il ne se lit pas, demandez à votre administrateur.

## Sous-titres incrustés {#subtitles-burn-in}

Les sous-titres en images (DVD, certaines diffusions) que le lecteur ne sait pas dessiner lui-même sont dessinés dans la vidéo par le serveur, ce qui demande un transcodage. Désactivez les sous-titres, ou choisissez une piste de sous-titres texte, pour l’éviter. Les administrateurs peuvent convertir une fois pour toutes les sous-titres en images en pistes texte, pour qu’ils n’aient plus jamais besoin d’être incrustés : voir [Sous-titres en images (OCR)](help:admin-subtitles).

## Trop de transcodages ? {#too-many-transcodes}

Administrateurs : un GPU rend le transcodage peu coûteux. Voir [Transcodage matériel et Détecter le matériel](help:admin-transcoding).
