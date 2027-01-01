---
title: Mise en mémoire tampon et lecture lente
summary: Que faire quand les vidéos s’arrêtent pour charger, démarrent lentement ou sont floues.
section: troubleshooting
audience: everyone
keywords: mise en mémoire tampon, buffering, chargement, ça tourne, lent, saccades, s’arrête, pauses, latence, lag, flou, mauvaise qualité, wifi, wi-fi, bande passante, erreur de lecture, image plus petite, résolution plus basse, serveur lent
related: streaming-quality, why-transcoding, remote-connection
order: 2
---

## Solutions rapides {#quick-fixes}

1. **Utilisez la qualité Auto.** Dans le menu de qualité du lecteur, choisissez **Auto**, ou définissez-la par défaut dans **Paramètres → Lecture → Qualité de streaming**. *Original* envoie le fichier complet, même sur une connexion lente.
2. **Vérifiez votre connexion.** Un Wi-Fi loin du routeur est la cause la plus fréquente. Essayez un câble, rapprochez-vous ou testez sur un autre appareil.
3. **Faites une courte pause.** Laisser charger quelques secondes peut suffire à passer un moment difficile.
4. **Choisissez une qualité plus basse** pour cette vidéo, par exemple *720p · 4 Mbit/s*.

## Trouver la cause avec Statistiques pour les geeks {#find-the-cause-with-stats-for-nerds}

Appuyez sur <kbd>I</kbd> dans le lecteur :

| Ligne | À regarder |
|---|---|
| **Réseau** | La vitesse de connexion mesurée. |
| **Débit** | Ce dont la vidéo a besoin. S’il est supérieur à *Réseau*, la lecture s’arrêtera pour charger. |
| **Tampon** | Les secondes chargées d’avance. Près de 0, la lecture est sur le point de s’arrêter. |
| **Images perdues** | Un pourcentage élevé signifie que c’est votre appareil, et non le réseau, qui ne suit pas. Essayez une qualité plus basse ou une autre application ou un autre navigateur. |
| **Lecture** / **Raison** | Un transcodage peut ralentir quand le serveur est chargé. Voir [Pourquoi y a-t-il un transcodage ?](help:why-transcoding). |

## Cela n’arrive qu’en dehors de chez moi {#it-only-happens-away-from-home}

La vitesse d’envoi (upload) du serveur limite tous ceux qui regardent depuis l’extérieur. Choisissez une qualité plus basse, ou demandez à votre administrateur une limite de débit à distance adaptée à la connexion.

## Cela arrive à tout le monde {#it-happens-to-everyone}

Si plusieurs personnes ont des coupures en même temps, le serveur est peut-être surchargé par des transcodages. Prévenez votre administrateur ; il peut consulter les sessions actives dans **Administration → Vue d’ensemble**.

Quand l’ordinateur qui convertit un film n’est plus disponible, certains films s’arrêtent une fois un instant et reprennent au même endroit.

## Quand le serveur n’arrive pas à suivre : un réglage plus rapide {#faster-setting}

Quand le serveur ne peut pas convertir un film au rythme de la lecture, il réagit de lui-même :

1. **Les autres films laissent la place.** La conversion des films qui ont déjà beaucoup d’avance se met un moment en pause, pour que le serveur ait plus de temps pour celui qui démarre ou qui est sur le point de s’arrêter. Leur lecture continue avec ce qui est déjà prêt, et leur conversion reste en pause au plus 20 secondes par minute pour chaque spectateur qui a besoin de ce temps.
2. **Un réglage plus rapide.** Si c’est le processeur qui convertit, le film continue avec un réglage plus rapide. L’image reste presque la même. Si un film ne peut pas changer de réglage pendant la lecture, le suivant du même type démarre avec le réglage plus rapide.
3. **Un autre ordinateur.** Quand [d’autres ordinateurs](help:admin-transcoding#other-computers) aident votre serveur, un film toujours trop lent continue sur un ordinateur qui le convertit plus vite, ou revient sur le serveur depuis un ordinateur trop lent. Les films qui ne peuvent pas changer d’ordinateur sans s’arrêter restent où ils sont. N’importe quel PC Windows de la maison peut le faire : voir [Laisser d’autres ordinateurs aider](help:admin-other-computers).
4. **Une image plus petite**, mais seulement si rien d’autre n’aide : voir [Une image plus petite](help:buffering#smaller-picture).

Administrateurs : avec un réglage plus rapide, **Administration → Vue d’ensemble** affiche pour ce film *"Réglage plus rapide utilisé : ce serveur n’arrivait pas à suivre"*. Vous n’avez rien à faire, mais le [transcodage matériel](help:admin-transcoding) décharge le processeur de ce travail.

## Une image plus petite {#smaller-picture}

Quand tout cela ne suffit pas, le serveur réduit l’image : par exemple 720p au lieu de 1080p, puis 480p s’il le faut, mais jamais moins de 360p.

- **Dans Chrome, Edge et les navigateurs similaires**, avec *Original* ou une qualité que vous avez choisie, cela peut arriver au milieu d’un film. L’image reste alors plus petite jusqu’à la fin du film.
- **Dans les autres navigateurs, dans tous ceux d’un iPhone ou d’un iPad, sur les téléviseurs et dans les apps pour téléphone et TV**, le film garde sa résolution et le suivant du même type démarre avec une résolution plus basse.
- **Avec Auto**, le lecteur choisit lui-même la résolution, quel que soit l’appareil. Dans un navigateur et dans les apps TV pour Samsung, LG et Hisense, il attend un moment quand un réglage plus rapide est sur le point d’arriver. Si rien ne rend le serveur plus rapide, il baisse d’un cran et le dit : *"Qualité abaissée à 720p car le serveur convertit trop lentement"*. Il remonte une fois que le serveur a montré qu’il a largement de la marge, ce qui prend quelques minutes. Les apps pour téléphone et les autres apps TV ne distinguent pas un serveur lent d’une connexion lente : la résolution peut donc y changer plus tôt. Le film suivant du même type démarre en général avec ce que le serveur peut tenir, quelle que soit l’app.

Les films du même type démarrent ensuite à une résolution que le serveur peut tenir, et **Raison**, dans Statistiques pour les geeks, le dit : *"Démarrage en 720p : ce serveur n’arrivait pas à suivre en 1080p"*. Vous le voyez dans un navigateur et dans les apps TV pour Samsung, LG et Hisense ; les autres apps ne l’affichent pas. Quand un film montre que le serveur a largement de la marge, ceux d’après démarrent de nouveau à une résolution plus haute.

Les films qui viennent d’un fournisseur IPTV font exception : si l’un d’eux est lent, l’image ne change pas, ni dans ce film ni dans les suivants. C’est peut-être le fournisseur qui est lent, et une image plus petite n’y changerait alors rien.

Administrateurs : voici ce que signifient les notes de **Administration → Vue d’ensemble**. La ligne *Démarrage en* n’apparaît que dans la Vue d’ensemble de l’application web, pas dans celle de l’app pour téléphone.

| Note | Ce qu’elle signifie |
|---|---|
| *"Réglage plus rapide utilisé : Garage PC n’arrivait pas à suivre"* | L’ordinateur nommé dans la note était trop lent pour ce film avec le réglage habituel. Le film continue avec un réglage plus rapide, même s’il est maintenant converti ailleurs. L’image reste presque la même. |
| *"Image réduite à 720p : ce serveur n’arrivait pas à convertir en 1080p au rythme de la lecture"* | Le film continue avec une image plus petite. |
| *"Image réduite à 720p : Garage PC n’arrivait pas à convertir en 1080p au rythme de la lecture"* | L’ordinateur qui convertit ce film était trop lent et aucun autre ne ferait mieux. Le film y continue avec une image plus petite. |
| *"Démarrage en 720p : ce serveur n’arrivait pas à suivre en 1080p"* | Un film précédent était trop lourd pour le serveur en 1080p, donc celui-ci a démarré à une résolution plus basse. |
| *"Démarrage en 720p : Garage PC n’arrivait pas à suivre en 1080p"* | Un film précédent était trop lourd pour cet ordinateur en 1080p, donc celui-ci y a démarré à une résolution plus basse. |
| *"Le fichier arrive trop lentement pour la lecture : vérifiez le disque ou le partage réseau"* | Le fichier du film arrive trop lentement. Une image plus petite n’y changerait rien, donc la résolution reste la même. Vérifiez le disque, le partage réseau ou l’espace cloud où il se trouve. |
| *"La 4K HDR est trop lourde pour le processeur de ce serveur : activez l’accélération matérielle"* | Le processeur est trop lent pour ce film et le serveur ne peut plus rien changer. Il faut un GPU, dans ce serveur ou dans un autre ordinateur qui aide. |
| *"Déplacé depuis Garage PC : trop lent pour ce film"* | Un autre ordinateur convertissait ce film, mais l’ordinateur ou sa connexion allait trop lentement. Le film continue là où il est converti plus vite. |
| *"Déplacé depuis ce serveur : trop lent pour ce film"* | Ce serveur était trop lent pour le film, qui continue sur un autre ordinateur qui le convertit plus vite. |
| *"Déplacé depuis Garage PC : cet ordinateur ne prend aucun film pour le moment"* | L’ordinateur qui convertissait ce film n’en prend aucun pour le moment, par exemple parce qu’il est en pause. Le film continue sur un autre ordinateur ou sur ce serveur. |

Ce qui aide :

- Le [transcodage matériel](help:admin-transcoding) : un GPU convertit bien plus vite que le processeur.
- Moins de conversions en même temps.
- Une copie 1080p à côté d’un film 4K : beaucoup d’appareils peuvent la lire telle quelle, et il n’y a alors rien à convertir (voir [Une autre copie du titre](help:why-transcoding#another-copy)).

## Un instant d’attente après un saut {#after-a-skip}

Quand le serveur convertit la vidéo, ce qui est déjà converti reste prêt tant que vous regardez. Un saut en arrière est en général lu tout de suite, tout comme un saut en avant de 3 minutes environ au plus. Au-delà, le serveur doit repartir du nouvel endroit : cela prend à peu près 2 secondes ou plus, et davantage quand il convertit aussi pour d’autres personnes.

## « Le disque de transcodage est plein » {#segment-disk-full}

Administrateurs : **Administration → Vue d’ensemble** l’affiche pour un film quand le disque des vidéos converties n’a plus de place. Le film garde ce qui est déjà converti, s’arrête pour charger et reprend tout seul dès qu’il y a de la place. Si cela dure trop longtemps, le lecteur peut afficher une erreur : relancez le film.

- C’est le disque du dossier de transcodage : `/transcode` dans Docker, sinon `transcodes` dans le dossier de données, ou le dossier indiqué par `VIBE_TRANSCODE_DIR`.
- Dans Docker, ce dossier est souvent un petit disque en mémoire. Donnez-lui plus de place avec `size=`, sous `tmpfs` dans `docker-compose.yml`, ou placez-le sur un vrai disque.
- Un film converti a besoin de place jusqu’à sa fermeture, y compris pour la partie déjà regardée : environ 4 Go par heure à 8 Mbit/s. Fermez les films que personne ne regarde, ou choisissez une qualité plus basse.

## « Erreur de lecture » {#playback-error}

Choisissez **Essayer une qualité inférieure** dans le message d’erreur : le serveur convertira alors la vidéo. Si l’échec persiste, signalez le titre à votre administrateur (voir [Signaler un problème à votre administrateur](help:problem-with-a-title)).
