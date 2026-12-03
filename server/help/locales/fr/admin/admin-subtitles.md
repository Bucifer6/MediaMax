---
title: Sous-titres en images (OCR)
summary: Transformez les sous-titres en images des Blu-ray, DVD et de la TNT en pistes texte avec Tesseract, pour que téléphones et TV affichent du texte au lieu de les incruster.
section: admin
audience: admin
keywords: sous-titres, subtitles, ocr, tesseract, pgs, sup, vobsub, dvd, dvb, tnt, bitmap, sous-titres en images, incrustation, burn-in, convertir en texte, piste texte, tâche planifiée
related: admin-transcoding, admin-ai, subtitles, why-transcoding
order: 20
---

Les sous-titres des Blu-ray (PGS), des DVD (VobSub) et de la diffusion DVB sont des **images**, pas du texte. Le
lecteur web dessine lui-même les PGS, mais les sous-titres DVD et DVB, ainsi que les PGS dans les applications pour
téléphone et TV, doivent être dessinés dans la vidéo par le serveur (« incrustés »), ce qui coûte un transcodage.
{{product}} peut lire ces images avec le programme d’OCR gratuit **Tesseract** et enregistrer ce qu’il lit comme une
piste texte normale. Les spectateurs la voient alors dans chaque lecteur, par exemple sous le nom **English (OCR)** :
affichée dans leur propre style de sous-titres, consultable, filtrable pour les gros mots, et sans transcodage.

## Installer Tesseract {#installing-tesseract}

Tesseract est facultatif et ne fait pas partie de {{product}}. Installez-le avec votre gestionnaire de paquets, avec les
données de langue dont vous avez besoin :

- Debian / Ubuntu : `apt install tesseract-ocr tesseract-ocr-eng tesseract-ocr-ron`
- macOS : `brew install tesseract tesseract-lang`
- Windows : le programme d’installation du projet Tesseract (versions UB Mannheim), en cochant les langues nécessaires.
- Docker : Tesseract n’est pas dans l’image ; créez votre propre image `FROM` celle-ci en ajoutant
  `apt-get install tesseract-ocr`.

{{product}} trouve `tesseract` dans le PATH. S’il est ailleurs, définissez la variable d’environnement `VIBE_TESSERACT`
avec son chemin complet et redémarrez {{product}} (pour des raisons de sécurité, les pages d’administration ne peuvent
pas choisir un programme à exécuter). **Paramètres du serveur → Sous-titres** indique s’il a été trouvé, sa version et
les langues installées.

Chaque piste est lue avec les données de sa langue (le roumain avec `ron`, l’allemand avec `deu`, …). Quand ces données
ne sont pas installées, la piste est lue en anglais et la tâche indique quelles données de langue manquent ;
installez-les et convertissez de nouveau la piste pour un meilleur résultat.

## Convertir des sous-titres {#converting-subtitles}

- **Un seul titre** : ouvrez la recherche de sous-titres du titre (**Rechercher en ligne…**). Les administrateurs y
  voient ses pistes de sous-titres en images sous **Sous-titres bitmap**, chacune avec **Convertir en texte**. La lecture
  démarre aussitôt, une piste à la fois, en faible priorité, et la piste texte apparaît quand elle est terminée (un film
  prend en général quelques minutes).
- **Toute la bibliothèque** : activez **Lire les sous-titres bitmap chaque jour** dans **Paramètres du serveur →
  Sous-titres**. La tâche **OCR des sous-titres bitmap** met alors en file d’attente chaque piste en images sans copie
  texte, les titres les plus récents d’abord. Elle ne prend que les langues pour lesquelles Tesseract a des données et,
  si **Langues** est renseigné sur la même page, uniquement celles-ci. Elle lit les fichiers multimédias, donc le mode
  économe pour les disques (Administration → Stockage) la limite à la fenêtre de maintenance.

La file d’attente, avec la progression, les erreurs et **Arrêter**, se trouve en bas de **Paramètres du serveur →
Sous-titres**. Une piste arrêtée recommence depuis le début à l’exécution suivante.

## Du texte au lieu de l’incrustation {#text-instead-of-burn-in}

**Afficher la copie texte au lieu d’incruster** (activé par défaut) : un lecteur qui ne sait pas dessiner une piste en
images se voit proposer sa copie texte à la place, et la piste en images n’est plus proposée pour l’incrustation. Les
lecteurs qui dessinent eux-mêmes les images (le lecteur web avec PGS) proposent toujours les deux.

## Quelle qualité ? {#how-good-is-it}

Les sous-titres sont des images nettes et très contrastées, donc l’OCR est en général très précise. Les erreurs
courantes sont corrigées automatiquement (`|` lu à la place de `I` ou `l`, marques parasites dues aux contours). Les
lignes affichées en haut de l’image (panneaux, légendes) restent en haut. L’italique n’est pas conservé. Une copie texte
peut être supprimée depuis la recherche de sous-titres, comme un téléchargement.
