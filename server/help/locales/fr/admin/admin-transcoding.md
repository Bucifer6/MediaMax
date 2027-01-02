---
title: Transcodage matériel et détection du matériel
summary: Utilisez le GPU ou d’autres ordinateurs pour convertir la vidéo, trouvez la bonne méthode avec Détecter le matériel et ajustez les paramètres de transcodage.
section: admin
audience: admin
keywords: transcodage, transcoding, accélération matérielle, hardware acceleration, autres ordinateurs, autre pc, worker, répartition de charge, gpu, carte graphique, intel, quick sync, qsv, vaapi, amd, nvidia, nvenc, videotoolbox, raspberry pi, détecter le matériel, hevc, av1, tone mapping, hdr, transcodages simultanés, préréglage, preset, docker, /dev/dri
related: admin-other-computers, hwaccel-problems, admin-adaptive-streaming, why-transcoding
order: 6
---

{{product}} convertit (transcode) la vidéo uniquement quand un appareil ne peut pas lire l’original. Le CPU peut s’en charger, mais un GPU est bien plus rapide et consomme beaucoup moins d’énergie.

## L’activer {#turning-it-on}

1. Donnez à {{product}} l’accès au GPU (voir ci-dessous).
2. Ouvrez **Administration → Paramètres du serveur → Transcodage** et appuyez sur **Détecter le matériel**.
3. Le serveur liste les GPU qu’il voit et lance un transcodage de test de 2 secondes avec chaque méthode (encodage H.264, HEVC et AV1, décodage matériel, décodage HEVC 10 bits et tone mapping HDR). Chaque carte indique ce qui fonctionne, avec sa vitesse, ou l’erreur de ffmpeg.
4. Appuyez sur **Utiliser** sur la carte recommandée, puis sur **Enregistrer les modifications**.

Les résultats sont conservés jusqu’à ce qu’un GPU, son pilote ou ffmpeg change. {{product}} le vérifie à chaque démarrage et toutes les 6 heures, et ne teste que ce qui est différent (avec un autre ffmpeg : tout). La vérification toutes les 6 heures est la tâche planifiée **Détecter le matériel de transcodage** (Administration → Tâches planifiées) ; appuyez sur **Exécuter maintenant** à cet endroit, ou sur **Relancer la détection** ici, pour tout retester à tout moment.

## Plusieurs GPU : mode Avancé {#several-gpus-advanced-mode}

Le mode **Basique** utilise une seule méthode matérielle pour tout ce que ce serveur convertit, avec le CPU en secours. Passez le **Mode de configuration** sur **Avancé** pour lister plusieurs entrées, dans l’ordre où les essayer. Une entrée est un GPU avec ses propres réglages ; le même GPU peut figurer plusieurs fois avec des réglages différents, par exemple un préréglage axé sur la vitesse pour certains utilisateurs ou bibliothèques et un préréglage axé sur la qualité pour tout le reste. Dans **Détecter le matériel**, **Ajouter à la liste** ajoute une méthode fonctionnelle comme nouvelle entrée.

Chaque nouveau transcodage va à une entrée qui correspond et qui a de la place ; **Répartition de charge**, sous le tableau, décide laquelle :

| Par entrée | Ce que cela fait |
|---|---|
| **Transcodages max.** | Combien peuvent s’exécuter en même temps sur l’entrée. Les entrées d’un même GPU partagent aussi la limite de sessions du GPU (NVIDIA GeForce : 12 pour toutes les cartes de l’ordinateur ensemble). |
| **Réglages de l’encodeur** | Préréglages *Standard*, *Plus rapide*, *Qualité supérieure* ou *Faible latence* pour l’encodeur du GPU. |
| **Décoder sur le CPU quand ce GPU ne peut pas** | Quand le GPU ne peut pas décoder une source (constaté dans Détecter le matériel, ou lors d’un échec au démarrage), décoder sur le CPU et encoder quand même sur le GPU. Si c’est désactivé, ces sources sautent l’entrée. |
| **En cas d’échec au démarrage** | *Essayer les entrées suivantes*, ou *Arrêter* pour mettre fin aux tentatives à ce stade. |
| **Conditions** | N’utiliser l’entrée que pour certains codecs de sortie (H.264, HEVC, AV1), pour les sources HDR ou SDR, au-dessus ou en dessous d’une hauteur de source, avec ou sans sous-titres incrustés, ou pour certains utilisateurs ou bibliothèques. |

**Répartition de charge** décide quelle entrée disposant de place reçoit un nouveau transcodage : *Automatique*, *Remplir dans l’ordre de la liste*, *Le moins occupé d’abord* ou *Selon la part de chaque limite*. Avec *Automatique*, chaque film va à l’appareil qui a le plus de marge, d’après ce que {{product}} sait de la vitesse de chaque appareil, de son travail et du réseau. Les cartes graphiques passent en premier. Ce que seul ce serveur peut convertir suit alors l’ordre de la liste.

**Basculer sur le CPU** encode sur le CPU quand aucune entrée ne peut prendre un transcodage. Avec *Automatique*, le CPU de ce serveur prend aussi un film qu’il convertit bien mieux que les entrées qui ont de la place. Si c’est désactivé, les entrées sont utilisées malgré tout, même quand elles sont pleines ou que leurs conditions ne correspondent pas. Mais un nouveau film est alors refusé quand seuls d’autres ordinateurs pourraient le prendre et qu’aucun n’a de place. Avec *Automatique*, les entrées pleines restent inutilisées même dans ce cas, sauf pour ce que seul ce serveur convertit : un nouveau film est refusé quand aucune entrée de ce serveur n’a de place pour lui et qu’aucun autre ordinateur n’est assez rapide. Quand aucune entrée n’est utilisable, par exemple parce qu’elles sont toutes sur d’autres ordinateurs et que ceux-ci sont éteints, le CPU de ce serveur prend tout de même le film. Avec *Automatique*, un nouveau film est en revanche refusé quand l’un de ces ordinateurs est seulement en pause. Un film déjà en cours de lecture n’est jamais refusé. Dans les deux cas, une entrée pleine peut accepter pendant un moment un transcodage de plus que sa limite : quand *Auto* revient à une qualité précédente d’un film, souvent seule l’entrée qui l’a produite peut la poursuivre ; sinon, le film s’arrêterait et se rechargerait.

Les entrées mémorisent la carte par son adresse PCI ; elles continuent donc de fonctionner quand les nœuds de rendu ou les numéros d’adaptateur changent (carte ajoutée ou déplacée vers un autre emplacement). Le tableau de bord indique quelle entrée exécute chaque transcodage, et la liste indique combien sont en cours sur chacune.

## Autres ordinateurs {#other-computers}

D’autres ordinateurs Windows, Linux ou Mac peuvent convertir des films pour ce serveur, avec ou sans carte graphique, en mode Basique comme en mode Avancé. Vous les trouvez sous **Autres ordinateurs**, sur la page de transcodage.

**Un PC Windows :** installez-y Vibe Worker et approuvez-le. [Laisser d’autres ordinateurs aider](help:admin-other-computers) montre chaque étape. Il aide ensuite *Automatiquement*, et en mode Avancé ses appareils s’ajoutent d’eux-mêmes à la fin de votre liste, les cartes graphiques d’abord.

**Linux, un Mac ou Docker :** associez l’ordinateur avec une commande :

1. Sous **Ajouter un autre ordinateur**, ouvrez **Linux, Mac ou Docker : associer avec une commande**, saisissez un nom, appuyez sur **Associer** et copiez la commande affichée (la clé n’est affichée qu’une seule fois).
2. Sur l’autre ordinateur, installez {{product}} et exécutez cette commande : `vibe worker --server http://your-server:port --key …`. Laissez-la tourner, par exemple en tant que service.
3. L’ordinateur se connecte et teste son matériel, ce qui prend environ une minute.
4. Choisissez sous **L’utiliser** quand il doit aider. En mode Avancé, ajoutez aussi ses appareils à votre liste : ils figurent dans la liste **GPU / méthode** d’une entrée, sous le nom de l’ordinateur.

| **L’utiliser** | Ce que cela signifie |
|---|---|
| **Automatiquement** | L’ordinateur reçoit un film chaque fois qu’il est le mieux placé pour le convertir. |
| **Seulement si serveur occupé** | Il ne reçoit un film que si personne d’autre ne le convertit à l’aise. |
| **Jamais** | Il ne reçoit aucun film, même en mode Avancé, quoi qu’il y ait dans la liste. |

En mode Basique, un ordinateur associé avec une commande ne reçoit aucun film tant que vous n’avez pas choisi l’une des deux premières options. En mode Avancé, ces deux options ne diffèrent que si **Répartition de charge** est sur *Automatique* : sinon, c’est votre liste qui décide.

- Pour chaque ordinateur, la page indique ce qu’il fait, combien de films chacun de ses appareils convertit à peu près à la fois et la vitesse du réseau jusqu’à ce serveur.
- **Mettre en pause** laisse un ordinateur tranquille : il ne reçoit plus de nouveaux films jusqu’à ce que vous appuyiez sur **Continuer**. Les films qui peuvent changer d’ordinateur sans s’arrêter continuent ailleurs s’il y a de la place, les autres se terminent sur place. Si {{product}} est trop ancien pour cela sur cet ordinateur, mettez-le à jour là-bas.
- **Transcodages simultanés max.** ne compte que ce que ce serveur convertit lui-même. Quand le serveur a atteint cette limite, d’autres ordinateurs peuvent encore prendre des films.
- Le réseau compte aussi : une ligne de 100 Mbit/s transporte environ trois films Full HD à la fois.
- Un ordinateur dont la connexion est perdue trois fois en une heure ne reçoit un film que si personne d’autre ne le convertit à l’aise, jusqu’à ce qu’il ait tenu une heure. Quand c’est votre liste qui décide, il passe après toutes les autres entrées qui ont de la place.

L’autre ordinateur lit chaque film depuis ce serveur et renvoie la version convertie ; il n’a donc besoin ni de dossiers partagés ni de copies de la bibliothèque. La TV en direct, les sources distantes et les sous-titres texte à incruster restent sur ce serveur.

Quand la connexion à un ordinateur est coupée un court instant, le film continue avec ce qui est déjà prêt et cet ordinateur reprend son travail à son retour. S’il ne revient pas, un autre ordinateur ou ce serveur prend le relais. Tous les films ne peuvent pas changer d’ordinateur en cours de route, par exemple beaucoup de ceux qui ont un son surround ou qui sont en HEVC : un tel film s’arrête une fois un instant et reprend au même endroit. Dans une application Jellyfin, il peut se terminer par une erreur.

## Sous-titres incrustés {#burned-in-subtitles}

Quand un appareil ne peut pas afficher une piste de sous-titres par lui-même, le serveur les dessine dans l’image. Avec VA-API, Quick Sync ou NVIDIA, et quand **Détecter le matériel** indique que *Incrustation des sous-titres sur le GPU* fonctionne, cela se fait sur le GPU et la vidéo ne le quitte jamais, ce qui compte pour les films en 4K. Sinon, les sous-titres sont dessinés sur le CPU (le GPU continue de décoder et d’encoder). Si l’incrustation sur le GPU ne démarre pas, {{product}} passe de lui-même au CPU pour ce flux. Le tableau de bord affiche *Sous-titres incrustés sur le GPU* ou *sur le CPU*.

## Donner le GPU au serveur {#giving-the-server-the-gpu}

| Installation | Que faire |
|---|---|
| **Docker, Intel ou AMD** | Ajoutez le périphérique `/dev/dri:/dev/dri`. L’image contient déjà les pilotes. |
| **Docker, NVIDIA** | Installez le NVIDIA Container Toolkit et donnez le GPU au conteneur (`--gpus all`, capacités `gpu,video`). `nvidia-smi` doit fonctionner dans le conteneur. |
| **Service Linux** | Ajoutez l’utilisateur du service aux groupes `render` et `video` et installez le pilote VA-API. |
| **Windows** | Installez le pilote GPU à jour. Rien d’autre n’est nécessaire. |
| **Synology** | Associez `/dev/dri`. Si le test indique *permission denied*, exécutez `sudo chmod 666 /dev/dri/renderD128` (DSM le réinitialise au démarrage ; ajoutez-le comme tâche de démarrage). |
| **Raspberry Pi 4** | `v4l2m2m`, H.264 uniquement, environ un flux 1080p. Le Pi 5 n’a pas d’encodeur matériel. |

## Quand le serveur est trop lent {#too-slow}

{{product}} fait de lui-même ce qu’il peut ; il n’y a rien à activer. Quand un film est converti plus lentement qu’il n’est lu, ceux qui ont beaucoup d’avance lui laissent la place. Il reçoit ensuite un réglage plus rapide. Si cela ne suffit pas, il continue sur un autre ordinateur qui aide et qui est plus rapide ou, à défaut, reçoit une image plus petite. [Mise en mémoire tampon et lecture lente](help:buffering#faster-setting) explique ce que remarquent les spectateurs et ce que signifient les notes de **Administration → Vue d’ensemble**.

- Les films démarrent avec votre **Préréglage de l’encodeur** (plus bas). Quand le processeur n’arrive pas à suivre, c’est *superfast* qui est utilisé, sauf si le vôtre est déjà aussi rapide. Avec un préréglage plus lent que *veryfast*, certains films ne peuvent pas en changer pendant la lecture, souvent ceux qui ont un son surround : un tel film continue tel quel jusqu’à la fin, et le suivant du même type démarre avec *superfast*.
- Le serveur retient ce qu’il a fallu à un film. D’autres du même type (même codec de sortie, au-dessus de 1080p ou non, HDR ou non, avec ou sans sous-titres incrustés) démarrent avec cela quand au moins autant de conversions sont en cours, TV en direct et téléchargements compris. Quand l’un d’eux montre, sur au moins cinq minutes de film, que le serveur a largement de la marge, les suivants retrouvent une image plus grande ou votre propre préréglage. Avec *Auto*, le lecteur baisse souvent lui-même la résolution avant. Le serveur peut alors avoir besoin de quelques minutes d’un film pour en apprendre quelque chose, et parfois il n’en apprend rien.
- Le serveur l’oublie quand il redémarre, quand vous modifiez les paramètres de transcodage et après un nouveau test du matériel. Quand {{product}} choisit lui-même l’ordinateur (en mode Basique avec d’autres ordinateurs, ou avec *Automatique*), un appareil qui a eu besoin d’une image plus petite ne reçoit des films de la taille supérieure que si aucun autre ne les convertit à l’aise. Cela dure une semaine ; ensuite, un film y est de nouveau essayé dans sa taille complète.
- Quand un film est trop lent sur un autre ordinateur, il passe à un ordinateur plus rapide s’il y en a un ; sinon, son image y est réduite aussi. Il faut pour cela une machine distante avec l’une des dernières versions : elle dit si c’est sa connexion ou sa conversion qui est lente.
- Les films qui viennent d’un fournisseur IPTV reçoivent aussi le réglage plus rapide, mais leur image n’est pas réduite quand ils sont lents : une connexion lente peut ressembler à une conversion lente. Le serveur ne retient pas ce qu’il a fallu à un tel film. Ce film commence en revanche avec ce qu’il a fallu aux autres films du serveur, donc parfois avec une image plus petite.

## Autres paramètres {#other-settings}

| Paramètre | Ce que cela fait |
|---|---|
| **Activer le transcodage** | Si c’est désactivé, les appareils doivent lire l’original ou un remux. |
| **Codecs de sortie préférés**, **Autoriser l’encodage HEVC**, **Autoriser l’encodage AV1** | Avec un encodeur matériel, les appareils qui lisent le HEVC ou l’AV1 le reçoivent à environ deux tiers du débit du H.264. Jamais encodé sur le CPU. |
| **Transcodages simultanés max.** | Combien ce serveur en convertit à la fois. Ce que convertissent [d’autres ordinateurs](help:admin-transcoding#other-computers) ne compte pas. Les transcodages supplémentaires attendent ou sont refusés, mais un film déjà en cours de lecture continue. |
| **Préréglage de l’encodeur** | Encodage CPU uniquement : les préréglages plus rapides utilisent moins de CPU mais donnent une image plus douce. Quand un film n’arrive pas à suivre, ce film ou le suivant du même type reçoit un préréglage plus rapide (voir [plus haut](help:admin-transcoding#too-slow)). |
| **Tone mapping HDR vers SDR** et **Tone mapping sur le GPU si possible** | Préserve des couleurs justes sur les écrans SDR. |
| **Courbe de tone mapping** | La façon dont la luminosité HDR est comprimée en SDR : BT.2390, BT.2446 Method A, Spline, SMPTE ST 2094-40 et ST 2094-10, Hable, Reinhard, Möbius, Clip, Linear ou Gamma. *Automatique* conserve la valeur par défaut de chaque chaîne de traitement. libplacebo (Vulkan) dispose de toutes les courbes ; les chaînes CPU et OpenCL disposent de Hable, Reinhard, Möbius, Clip, Linear et Gamma (et de BT.2390 avec jellyfin-ffmpeg) ; VA-API et Quick Sync utilisent toujours la courbe du pilote. Une chaîne qui ne dispose pas de la courbe choisie utilise sa courbe par défaut. **Courbe par format HDR** en définit une différente pour HDR10, HDR10+, HLG ou Dolby Vision. |
| **Tone mapping des aperçus de navigation et des miniatures** | Les films HDR ont des couleurs correctes dans les aperçus de la barre de lecture et les miniatures d’épisodes, au lieu de couleurs grises et délavées. Les aperçus créés auparavant sont recréés lors de la prochaine exécution de **Générer les aperçus de navigation**. |

Si une courbe de tone mapping choisie échoue (une ancienne version de libplacebo peut ne pas avoir toutes les courbes), {{product}} réessaie avec la courbe par défaut. Si un transcodage matériel ne démarre pas, {{product}} réessaie automatiquement en logiciel et affiche *« Échec du transcodage matériel, logiciel utilisé »* sur le tableau de bord. Consultez [Le transcodage matériel ne fonctionne pas](help:hwaccel-problems).
