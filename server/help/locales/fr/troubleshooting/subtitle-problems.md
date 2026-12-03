---
title: Sous-titres absents ou désynchronisés
summary: Que faire quand les sous-titres ne s’affichent pas, sont en avance ou en retard, s’affichent mal ou mettent longtemps à apparaître.
section: troubleshooting
audience: everyone
keywords: sous-titres, subtitles, absents, manquants, ne s’affichent pas, désynchronisés, décalés, en avance, en retard, décalage, mauvaise langue, caractères bizarres, illisibles, trop petits, incrustation, burn-in, lent, opensubtitles
related: subtitles, no-sound, why-transcoding
order: 4
---

## Les sous-titres n’apparaissent pas {#subtitles-don-t-appear}

1. Vérifiez qu’une piste est sélectionnée dans le menu **Sous-titres** du lecteur (ou appuyez sur <kbd>C</kbd>).
2. Si le menu est vide, le fichier n’en contient pas. Essayez **Rechercher en ligne…** dans le menu des sous-titres, si votre serveur le propose.
3. *Forcés uniquement* n’affiche que les panneaux et les répliques en langue étrangère. Choisissez une piste complète, ou modifiez **Paramètres → Lecture → Sous-titres**.
4. Fichiers longs : les sous-titres apparaissent dès que la première partie a été lue, puis se complètent pendant que vous regardez. Patientez quelques secondes.

## Ils sont en avance ou en retard {#they-re-early-or-late}

Utilisez **Synchro et décalage** dans le menu des sous-titres, ou appuyez sur <kbd>G</kbd> (plus tôt) et <kbd>H</kbd> (plus tard) par pas de 0,1 seconde. S’ils se décalent de plus en plus au fil du temps, le fichier de sous-titres a été fait pour une autre version de la vidéo (par exemple une fréquence d’images ou un montage différents) ; essayez une autre piste ou téléchargez-en une qui correspond.

## Ils s’affichent mal {#they-look-wrong}

- **Trop petits, difficiles à lire** : modifiez **Taille**, **Arrière-plan** et **Bord du texte** dans **Paramètres → Lecture → Sous-titres**.
- **Cachés derrière du texte dans l’image** : réglez **Position** sur *Surélevé* ou augmentez **Hauteur depuis le bas**.
- **Styles élaborés absents ou trop chargés** : réglez **Styles ASS/SSA** sur *Auto* pour l’apparence propre au fichier, ou sur *Mon style* pour du texte simple.
- **Caractères étranges** : le fichier de sous-titres utilise un encodage de texte inhabituel. Signalez-le à votre administrateur.

## Choisir des sous-titres fait redémarrer ou recharger la vidéo {#picking-subtitles-makes-the-video-restart-or-reload}

Les sous-titres des DVD et de certaines diffusions sont des images que le lecteur ne sait pas dessiner : le serveur les incruste donc dans la vidéo. Cela nécessite une conversion, qui redémarre le flux et sollicite davantage le serveur. Choisissez une piste texte s’il y en a une : une piste marquée *(OCR)* est une copie texte des images. Les administrateurs peuvent en créer une avec [Sous-titres à partir d’images (OCR)](help:admin-subtitles).

## Les grossièretés s’affichent sous la forme f*** ou **** {#swear-words-show-as-f-or}

**Masquer les grossièretés** est activé (il l’est par défaut pour les profils enfant). Désactivez-le dans **Paramètres → Lecture → Sous-titres → Ajuster**.
