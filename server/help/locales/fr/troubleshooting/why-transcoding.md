---
title: Pourquoi y a-t-il un transcodage ?
summary: Ce que signifient lecture directe, remux et transcodage, et chaque raison affichée sur la ligne « Raison » du lecteur.
section: troubleshooting
audience: everyone
keywords: transcodage, transcoder, transcode, transcoding, remux, lecture directe, direct play, direct stream, flux direct, pourquoi, raison, statistiques pour les geeks, stats for nerds, non pris en charge, codec, conteneur, débit, tone mapping, hdr, dolby vision, audio, cpu, processeur, qualité
related: streaming-quality, hdr-dolby-vision, audio, admin-transcoding
order: 1
---

Appuyez sur <kbd>I</kbd> dans le lecteur (ou **Infos** / **Bleu** sur la télécommande, dans les apps TV pour Samsung, LG et Hisense) pour ouvrir *Statistiques pour les geeks*. La ligne **Lecture** indique comment la vidéo vous parvient, et la ligne **Raison** en donne les raisons. Chaque raison renvoie à son explication, le plus souvent ci-dessous.

## Lecture directe, remux et transcodage {#methods}

| Méthode | Ce qui se passe | Qualité | Charge du serveur |
|---|---|---|---|
| **Lecture directe** | Votre appareil lit le fichier d’origine. | Originale | Aucune |
| **Flux direct (remux)** | La vidéo est copiée dans un format accepté par votre appareil ; parfois, seul l’audio est converti. | Image d’origine | Très faible |
| **Transcodage** | Le serveur convertit la vidéo. | Peut être inférieure | Élevée (sauf si le serveur a un GPU) |

Un remux n’a rien d’inquiétant. Un transcodage est normal pour les appareils anciens et les connexions lentes, mais s’il se produit souvent, les conseils ci-dessous peuvent aider.

## Codec vidéo non pris en charge {#video-codec}

*"codec vidéo hevc non pris en charge"* (ou `av1`, `vc1`, `mpeg2video`…) : votre appareil ou navigateur ne sait pas décoder ce type de vidéo, donc le serveur la convertit en H.264.

- Chrome et Firefox ne peuvent pas lire le HEVC (H.265) sur certains ordinateurs. Essayez le navigateur Edge ou Safari, ou l’application pour téléphone ou TV.
- Les TV et clés de streaming anciennes ne lisent souvent pas l’AV1.

## Vidéo 10 bits non prise en charge {#ten-bit}

*"hevc 10 bits non pris en charge"* : l’appareil lit la vidéo 8 bits normale de ce type, mais pas la version 10 bits (fréquente en HDR et dans les animes). Le serveur la convertit en 8 bits.

## Résolution trop élevée {#resolution}

*"la résolution dépasse 1080p"* (ou une largeur comme *"la résolution dépasse 1920 pixels de large"*) : la vidéo est plus grande que ce que votre appareil ou votre écran prend en charge, par exemple de la 4K sur une TV 1080p, donc elle est réduite.

## Le HDR nécessite un tone mapping {#hdr-tone-mapping}

*"HDR10 nécessite un tone mapping pour cet appareil SDR"*, *"HLG nécessite un tone mapping pour cet appareil"*, *"Dolby Vision profile 5 nécessite un tone mapping pour cet appareil"* ou *"Dolby Vision profile 5 n’a pas de couche HDR10 de secours ; tone mapping"* : la vidéo est en HDR mais votre écran (ou navigateur) ne peut pas afficher le HDR, donc le serveur convertit les couleurs en SDR. Sans cela, l’image paraîtrait grise et délavée. Voir [Le HDR et le Dolby Vision expliqués](help:hdr-dolby-vision).

## Dolby Vision remuxé en HDR10 {#dolby-vision-dual-layer}

*"Dolby Vision profile 7 (double couche) remuxé vers sa couche de base HDR10"* : un fichier de type Blu-ray UHD dont les couches Dolby Vision supplémentaires perturbent la plupart des lecteurs. Le serveur les retire sans réencoder, et vous obtenez un HDR10 propre en pleine qualité.

## Le Dolby Vision ne peut pas être remuxé {#dolby-vision-ffmpeg}

*"Ce FFmpeg ne peut pas remuxer le Dolby Vision 8 avec sa signalisation Dolby Vision"* : votre appareil prend en charge le Dolby Vision, mais le ffmpeg du serveur est trop ancien pour le transmettre. Vous obtenez la version HDR10 (ou une version avec tone mapping). Administrateurs : mettez à jour ffmpeg (l’image Docker et les versions publiées en incluent un qui convient).

## Format audio non pris en charge {#audio-format}

*"codec audio dts non pris en charge"*, *"TrueHD Atmos → E-AC-3 5.1 : l’appareil ne peut pas lire le TrueHD"*, *"DTS-HD MA → DTS core : l’appareil lit le DTS mais pas le DTS-HD"* : l’appareil ne sait pas lire ce format audio, donc seul l’audio est converti. L’image est en général copiée telle quelle (un remux). Le Dolby Atmos et le DTS:X deviennent un son surround ordinaire.

## Traitement audio demandé {#audio-processing}

*"AAC 2.0 → AAC 2.0 : traitement audio demandé"* : vous avez activé **Mode nuit**, **Renfort des dialogues**, **Normaliser le volume** ou un décalage de synchro labiale négatif, et cet appareil ne peut les obtenir que du serveur. Seul l’audio est réencodé. Désactivez-les dans **Paramètres → Lecture → Audio** pour retrouver le son d’origine.

*"FLAC → AAC 2.0 : transcodage demandé"* signifie qu’un transcodage a été demandé (par exemple **Essayer une qualité inférieure** après une erreur), donc l’audio est converti en même temps que la vidéo.

## Conteneur non pris en charge {#container}

*"conteneur mkv non pris en charge"* (ou `avi`, `ts`…) : l’appareil ne sait pas ouvrir ce type de fichier, mais peut lire son contenu. Le serveur le réempaquette (remux) sans toucher à l’image.

## Débit trop élevé {#bitrate}

*"le débit de 45 000 kbit/s dépasse 8 000 kbit/s"* : le fichier demande plus de bande passante que ne le permettent votre réglage de qualité, votre connexion ou la limite à distance du serveur. Choisissez **Original** dans le menu de qualité si votre connexion le supporte, ou voir [Mise en mémoire tampon et lecture lente](help:buffering).

## Piste audio autre que celle par défaut {#audio-track}

*"piste audio autre que celle par défaut sélectionnée"* : vous avez choisi une piste audio autre que celle par défaut du fichier, et ce lecteur ne peut pas changer de piste dans le fichier d’origine, donc le serveur le réempaquette avec la piste choisie.

## Transcodage non autorisé {#transcoding-not-permitted}

*"transcodage non autorisé"* : le transcodage est désactivé pour votre compte ou pour tout le serveur, donc le fichier d’origine est envoyé quand même, même si votre appareil risque de ne pas le lire. S’il ne se lit pas, demandez à votre administrateur.

## Sous-titres incrustés {#subtitles-burn-in}

Les sous-titres en images (DVD, certaines diffusions) que le lecteur ne sait pas dessiner lui-même sont dessinés dans la vidéo par le serveur, ce qui demande un transcodage. Désactivez les sous-titres, ou choisissez une piste de sous-titres texte, pour l’éviter. Les administrateurs peuvent convertir une fois pour toutes les sous-titres en images en pistes texte, pour qu’ils n’aient plus jamais besoin d’être incrustés : voir [Sous-titres en images (OCR)](help:admin-subtitles).

## Une autre copie du titre {#another-copy}

*"Lecture de la version 1080p : il faudrait convertir le fichier 4K"* : ce titre a plusieurs fichiers et votre appareil ne peut pas lire le meilleur tel quel. Le serveur lit donc une copie équivalente : le même montage, avec votre langue et vos sous-titres, et un son avec autant de canaux. La lecture démarre plus vite et ne coûte presque rien au serveur.

*"Conversion de la version 1080p : le fichier 4K demande plus de travail"* : aucun fichier de ce titre n’est lisible tel quel sur votre appareil, donc le serveur convertit celui qui demande le moins de travail.

Une copie plus petite que l’image obtenue par conversion n’est jamais utilisée. Sur un écran 4K, le 1080p est jugé suffisant ; choisissez *4K · 40 Mbit/s* dans le menu de qualité pour que le fichier 4K soit converti malgré tout.

Dans l’app pour téléphone et TV, vous pouvez choisir une version sur la page du titre : c’est toujours celle-là qui est lue.

Administrateurs : quand un titre a des copies mais est quand même converti, **Administration → Vue d’ensemble** indique pourquoi chaque copie n’a pas été utilisée, par exemple *"Copie 1080p non utilisée : 14 s de moins"* (un autre montage) ou *"Copie 1080p non utilisée : aucune piste audio correspondante"*.

## Démarrage avec une image plus petite {#smaller-start}

*"Démarrage en 720p : ce serveur n’arrivait pas à suivre en 1080p"* : ce n’est pas la raison pour laquelle la vidéo est convertie, mais celle pour laquelle son image est plus petite que prévu. Le serveur n’a pas pu convertir un film précédent du même type au rythme de la lecture, donc celui-ci démarre à une résolution que le serveur peut tenir. Voir [Une image plus petite](help:buffering#smaller-picture).

## Trop de transcodages ? {#too-many-transcodes}

Un transcodage se met en pause dès qu’environ 3 minutes sont prêtes d’avance, et reprend à temps, avant qu’elles ne soient épuisées. Sous Windows, il faut pour cela le FFmpeg fourni avec {{product}}, et tant que le film n’est pas fermé, son fichier ne peut être ni déplacé, ni remplacé, ni supprimé, et la carte graphique qui le convertit reste utilisée.

Administrateurs : un GPU rend le transcodage peu coûteux. Voir [Transcodage matériel et Détecter le matériel](help:admin-transcoding).
