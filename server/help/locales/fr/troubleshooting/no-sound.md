---
title: Pas de son ou mauvaise piste audio
summary: Corriger les vidéos muettes, la mauvaise langue, les dialogues trop faibles et le son désynchronisé.
section: troubleshooting
audience: everyone
keywords: pas de son, aucun son, muet, silencieux, sourdine, audio, mauvaise langue, faible, dialogues, fort, barre de son, soundbar, ampli, récepteur, atmos, dts, désynchronisé, décalage, synchro labiale, lip sync, écho
related: audio, why-transcoding, subtitle-problems
order: 3
---

## Aucun son {#no-sound-at-all}

1. Vérifiez que le lecteur n’est pas en sourdine (appuyez sur <kbd>M</kbd>) et que le volume est monté (<kbd>↑</kbd>).
2. Vérifiez le volume de l’appareil lui-même, et que l’onglet du navigateur n’est pas en sourdine.
3. Essayez une autre piste audio depuis le menu **Audio** (ou appuyez sur <kbd>A</kbd>). Certains fichiers ont une première piste défectueuse ou contenant uniquement des commentaires.
4. Avec une barre de son ou un ampli AV : sélectionnez la bonne entrée et vérifiez le réglage de sortie audio de la TV (par exemple *HDMI ARC* ou *PCM*).
5. Désactivez **Mode nuit**, **Renfort des dialogues** et **Normaliser le volume** dans **Paramètres → Lecture → Audio**, puis réessayez.

Si un titre n’a pas de son sur aucun appareil, le problème vient probablement du fichier : [prévenez votre administrateur](help:problem-with-a-title).

## Mauvaise langue {#wrong-language}

Choisissez la bonne piste dans le menu **Audio**. Pour l’obtenir automatiquement la prochaine fois, réglez **Paramètres → Lecture → Langue audio préférée**. Chaque profil a son propre réglage.

## Dialogues trop faibles, effets trop forts {#dialogue-too-quiet-effects-too-loud}

Activez **Renfort des dialogues** et **Mode nuit** dans **Paramètres → Lecture → Audio** (ou dans le menu audio du lecteur).

## Le son est décalé par rapport à l’image {#sound-is-out-of-sync-with-the-picture}

- **Toujours en retard sur cet appareil** (souvent avec une barre de son ou un ampli) : réglez **Paramètres → Lecture → Audio → Synchro labiale sur cet appareil**.
- **Dans une seule vidéo** : utilisez **Synchro et décalage** dans le menu audio ou sous-titres du lecteur.

## Pas de Dolby Atmos ni de son surround {#no-dolby-atmos-or-surround}

Les navigateurs annoncent souvent uniquement la stéréo, même avec un ampli branché : le serveur envoie donc de la stéréo. Utilisez l’application TV ou mobile pour le surround. L’Atmos devient aussi un simple surround lorsque le serveur convertit l’audio ou lorsque les options de confort d’écoute sont activées. **Paramètres → Lecture → Audio** montre ce que votre appareil a annoncé ; *Statistiques pour les geeks* (<kbd>I</kbd>) montre ce que vous recevez et pourquoi.
