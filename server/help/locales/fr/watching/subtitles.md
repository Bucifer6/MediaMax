---
title: "Sous-titres : choix, style et synchronisation"
summary: Activer les sous-titres, choisir une langue, modifier leur apparence, corriger leur synchronisation et rechercher ceux qui manquent.
section: watching
audience: everyone
keywords: sous-titres, subtitles, sous-titrage, cc, malentendants, langue, forcés, srt, ass, pgs, style, taille, couleur, arrière-plan, police, synchro, synchronisation, décalage, délai, opensubtitles, grossièretés, gros mots, jurons, censure, remplacer des mots, enfants, ocr
related: subtitle-problems, audio, playing-videos
order: 3
---

## Activer les sous-titres {#turning-subtitles-on}

Dans le lecteur, ouvrez le menu **Sous-titres** et choisissez une piste, ou appuyez sur <kbd>C</kbd> pour les faire défiler. Sur une télécommande de TV, le bouton **Rouge** fait de même.

Pour un choix automatique à chaque fois, réglez **Paramètres → Lecture** :

- **Langue de sous-titres préférée**.
- **Sous-titres** :
  - *Intelligent* (par défaut) : les sous-titres dans votre langue de sous-titres préférée s’activent pour chaque film et épisode. Si un titre n’en a pas dans cette langue, votre deuxième langue de sous-titres est utilisée, puis l’anglais. Si votre langue de sous-titres préférée est *Aucune*, les sous-titres anglais ne s’activent que lorsque l’audio n’est pas en anglais ; sinon, seuls les sous-titres forcés s’affichent (panneaux ou dialogues en langue étrangère).
  - *Par défaut* : les sous-titres que le fichier marque comme par défaut ou forcés.
  - *Toujours* : des sous-titres dans votre langue à chaque fois.
  - *Forcés uniquement* : uniquement les lignes destinées à tous, comme les panneaux ou les dialogues en langue étrangère.
  - *Aucun* : pas de sous-titres, sauf si vous les activez.

## Modifier leur apparence {#changing-how-they-look}

**Paramètres → Lecture → Sous-titres** affiche un aperçu en direct. Vous pouvez modifier :

- **Taille**, **Couleur**, **Arrière-plan** (aucun, ombre portée, cadre translucide ou cadre opaque) et **Police**.
- **Bord du texte** : contour, ombre portée ou aucun.
- **Position** et **Hauteur depuis le bas**, pour les placer au-dessus du texte incrusté dans l’image.
- **Styles ASS/SSA** : *Auto* conserve les styles élaborés du fichier (karaoké, panneaux, couleurs) lorsque votre appareil sait les afficher ; *Mon style* affiche du texte simple dans votre style.

Les mêmes options se trouvent dans le lecteur, sous **Sous-titres → Style des sous-titres…**.

## Masquer les grossièretés {#hiding-swear-words}

Sous **Ajuster** dans **Paramètres → Lecture → Sous-titres** (et dans **Paramètres → Lecture** de l’application), activez **Masquer
les grossièretés**. Les grossièretés dans les sous-titres anglais et roumains sont masquées sous la forme `f***`, ou `****` si vous choisissez
*Étoiles uniquement*. Seuls les mots entiers sont masqués : les mots qui en contiennent simplement un (comme *Scunthorpe* ou *class*) sont laissés
tels quels. Les profils enfants ont cette option activée dès le départ.

Les **Remplacements de mots** remplacent n’importe quel mot ou expression par un autre, par exemple *damn* → *darn*. Ils s’appliquent aux mots entiers, quelle que soit
la casse, dans tous les lecteurs, avant le masquage des grossièretés.

Les deux fonctionnent avec les sous-titres texte. Les sous-titres sous forme d’images (Blu-ray, DVD) ne peuvent pas être modifiés ; choisissez leur copie texte
(marquée *OCR*) si votre serveur en a créé une.

## Quand les sous-titres sont en avance ou en retard {#when-subtitles-are-early-or-late}

Ouvrez **Sous-titres → Synchro et décalage** dans le lecteur, ou appuyez sur <kbd>G</kbd> (plus tôt) et <kbd>H</kbd> (plus tard) par pas de 0,1 seconde. Le réglage s’applique à cette vidéo.

## Trouver les sous-titres manquants {#finding-missing-subtitles}

Si OpenSubtitles est configuré sur votre serveur, **Sous-titres → Rechercher en ligne…** dans le lecteur trouve et télécharge des sous-titres dans votre langue.

## Sous-titres sous forme d’images {#picture-based-subtitles}

Les sous-titres Blu-ray (PGS) sont dessinés par le lecteur web. Les sous-titres DVD et certains sous-titres de diffusion TV (ainsi que les sous-titres Blu-ray dans les applications) doivent être incrustés dans l’image par le serveur, ce qui nécessite une conversion et peut prendre un moment à démarrer.

Votre serveur les a peut-être convertis en texte par OCR : ces pistes apparaissent par exemple sous le nom **English (OCR)** et
fonctionnent comme n’importe quel sous-titre texte, dans votre style et sans conversion.

Toujours un problème ? Voir [Sous-titres manquants ou désynchronisés](help:subtitle-problems).
