---
title: Laisser d’autres ordinateurs aider
summary: Installez Vibe Worker sur un autre PC Windows, approuvez-le et laissez-le convertir des films pour votre serveur.
section: admin
audience: admin
keywords: vibe worker, autres ordinateurs, autre pc, deuxième ordinateur, aide, worker, approuver, code, demande, pause, batterie, utilisé, icône, horloge, service en arrière-plan, mise à jour, mémoire, supprimer, redemander, serveur lent, convertir, transcodage
related: admin-transcoding, buffering, admin-updates, admin-security
order: 6.5
---

Quand un appareil ne peut pas lire un film tel quel, {{product}} le convertit. C’est beaucoup de travail pour un petit serveur. Un autre PC Windows de la maison peut s’en charger, avec ou sans carte graphique. Vous y installez un petit programme, **Vibe Worker**, et vous approuvez le PC une seule fois. Ensuite, il aide de lui-même.

Le PC lit chaque film par le réseau de la maison et n’en garde aucune copie. Il n’a pas besoin de dossiers partagés.

## Ce qu’il vous faut {#needs}

- Un PC sous Windows 10 ou 11 (64 bits), sur le même réseau domestique que le serveur. Un câble réseau vaut mieux que le Wi-Fi : 100 Mbit/s transportent environ trois films Full HD à la fois.
- Pas le PC sur lequel tourne le serveur. Celui-là convertit déjà des films.
- Pour Linux, un Mac ou Docker, il y a une commande : voir [Autres ordinateurs](help:admin-transcoding#other-computers).

## Installer Vibe Worker {#install}

1. Sur l’autre PC, ouvrez {{product}} dans un navigateur, connectez-vous en tant qu’administrateur et allez dans **Administration → Paramètres du serveur → Transcodage → Autres ordinateurs**.
2. Sous **Ajouter un autre ordinateur**, cliquez sur le bouton de téléchargement et ouvrez le fichier. Le programme d’installation est en anglais.
3. Windows peut signaler un éditeur inconnu. Cliquez sur **Informations complémentaires**, puis sur **Exécuter quand même**. Là où *Smart App Control* (Contrôle intelligent des applications) est activé, Windows peut refuser complètement le programme : ce PC ne peut alors pas aider.
4. Choisissez comment il doit fonctionner (voir [plus bas](help:admin-other-computers#background)). En cas de doute, gardez ce qui est coché.
5. À la fin, la page de Vibe Worker s’ouvre. Donnez un nom au PC et cliquez sur **Commencer**.

Le programme d’installation refuse un dossier que d’autres utilisateurs du PC pourraient modifier, et en indique un qui est sûr. Le plus simple est de garder le dossier qu’il propose.

## Connecter et approuver {#approve}

1. La page trouve votre serveur toute seule. Cliquez sur **Se connecter**. Elle affiche un code à six chiffres.
2. Ouvrez {{product}} dans un navigateur, ou dans la dernière version de l’app pour téléphone, et allez dans **Administration → Vue d’ensemble**. Vous y voyez que le PC veut aider, avec un code.
3. **Comparez les deux codes.** Cliquez sur **Approuver** seulement s’ils sont identiques. S’ils ne le sont pas, ou si personne chez vous ne vient de faire cela, cliquez sur **Refuser**.
4. Le PC teste son matériel. Cela prend environ une minute. Ensuite, il aide.

Une demande est valable 10 minutes. Passé ce délai, cliquez sur **Redemander** sur le PC et approuvez-le une nouvelle fois.

Quand **Les nouveaux ordinateurs peuvent demander à se joindre** est désactivé, aucun nouveau PC ne peut faire de demande. Ceux que vous avez approuvés continuent d’aider.

## Si le serveur n’est pas trouvé {#not-found}

- Le serveur est-il allumé, et les deux ordinateurs sont-ils sur le même réseau ? Un Wi-Fi invité est un réseau à part.
- Un VPN est-il actif sur l’un des deux ? Désactivez-le et cliquez sur **Rechercher à nouveau**.
- Le serveur tourne-t-il sous Windows ? Son réseau doit alors être réglé sur *Privé* dans les paramètres de Windows.
- Le serveur tourne-t-il dans Docker ? Souvent, il n’est alors pas trouvé tout seul. Cliquez sur **Saisir l’adresse** et saisissez celle que vous utilisez à la maison dans le navigateur, par exemple `192.168.1.20:8484`. Si la page vous interroge ensuite sur deux adresses, cliquez sur **Continuer** : c’est normal avec Docker. Si l’adresse du serveur change plus tard, saisissez-la aussi sur le PC.
- Un proxy inverse transmet-il tout au serveur ? Saisissez l’adresse du serveur lui-même, pas celle du proxy. Si le proxy se trouve dans un conteneur sur le PC du serveur, d’autres ordinateurs peuvent être refusés malgré tout : ajoutez-le dans **Administration → Réseau et HTTPS** comme proxy de confiance (voir [Réseau et HTTPS](help:admin-network)).

## Quand il aide {#use}

Sous **Autres ordinateurs**, chaque PC a le choix **L’utiliser** :

| **L’utiliser** | Ce que cela signifie |
|---|---|
| **Automatiquement** | Le PC reçoit un film chaque fois qu’il est le mieux placé pour le convertir. Un PC que vous venez d’approuver commence ainsi, sauf si **Seulement si serveur occupé** avait été choisi pour lui auparavant. |
| **Seulement si serveur occupé** | Il ne reçoit un film que si personne d’autre ne le convertit à l’aise. |
| **Jamais** | Il ne reçoit aucun film. |

En mode Avancé, votre propre liste compte aussi. Les appareils d’un PC approuvé s’ajoutent d’eux-mêmes à la fin de cette liste, et vous pouvez les déplacer. La TV en direct et certains autres films sont toujours convertis sur le serveur.

**Mettre en pause** laisse le PC tranquille jusqu’à ce que quelqu’un clique sur **Continuer**. Vous pouvez le faire sous **Autres ordinateurs**, et toute personne devant le PC peut le faire sur place. Les films qu’il est en train de convertir continuent ailleurs ou se terminent sur place.

Le PC se retient aussi de lui-même :

- **Pendant que quelqu’un l’utilise**, si vous le souhaitez : activez **Convertir seulement quand personne n’utilise cet ordinateur** sur sa page. Utilisé veut dire : une touche ou la souris dans les 5 dernières minutes, un programme en plein écran, ou d’autres programmes qui occupent le processeur. Sans cette option, il continue d’aider, mais ses propres programmes passent d’abord.
- **Pendant un jeu ou un autre programme en plein écran**, il ne reçoit un film que si personne d’autre ne le convertit à l’aise. Si l’option ci-dessus est activée, il ne prend alors aucun nouveau film.
- **Sur batterie**, un portable ne prend pas de nouveaux films. Branchez-le, aussi pour le test du matériel.
- **En veille**, il ne peut pas aider. Tant qu’il convertit un film, il reste éveillé. Pour l’avoir toujours à disposition, choisissez un délai plus long dans les paramètres d’alimentation de Windows.

## Ce que signifie chaque état {#states}

| Sous **Autres ordinateurs** | Ce que cela signifie |
|---|---|
| *Garage PC veut aider à convertir des films* | Il vous attend. Comparez les codes, puis cliquez sur **Approuver** ou **Refuser**. |
| *Approuvé, mais pas encore connecté.* | Il devrait se connecter en une minute. Sinon, regardez la page sur ce PC. |
| *Il teste son matériel pour la première fois.* | Attendez environ une minute. |
| *Prêt* | Il aide quand c’est nécessaire. |
| *Convertit 2 films* | Il est au travail. |
| *En pause* | Quelqu’un a cliqué sur **Mettre en pause**. Cliquez sur **Continuer** quand il peut de nouveau aider. |
| *Sur batterie* | Branchez-le. |
| *En attente : quelqu’un utilise cet ordinateur* | Quelqu’un y a utilisé une touche ou la souris, un programme y tourne en plein écran, ou d’autres programmes occupent le processeur. Il reprend de lui-même, au plus tard environ 5 minutes après la fin de tout cela. S’il attend toujours alors que personne n’est là, ouvrez **Vibe Worker** depuis le menu Démarrer sur ce PC : son icône est peut-être fermée. |
| *En veille depuis 21:40* | Il s’est mis en veille ou a été éteint. Il revient de lui-même quand il est allumé. |
| *Injoignable depuis 21:40* | Il est éteint, il installe une mise à jour (cela prend une minute ou deux), ou son réseau est interrompu : il revient de lui-même quand c’est terminé. Comme application à côté de l’horloge, il est aussi injoignable tant que votre session n’y est pas ouverte. Si quelqu’un a cliqué sur *Exit* dans le menu de son icône, ouvrez **Vibe Worker** depuis le menu Démarrer sur ce PC. |
| *Aide seulement quand les autres sont occupés : la connexion avec lui a été perdue trois fois en une heure.* | Sa connexion n’est pas stable. Un câble réseau aide souvent. Il reçoit de nouveau des films comme avant une fois qu’il a tenu une heure. |
| *Aide seulement quand les autres sont occupés : un programme y tourne en plein écran.* | Cela se termine avec le programme. |
| *Cet ordinateur figure deux fois dans la liste.* | Il était associé par une commande, et il a maintenant Vibe Worker. Cliquez sur **Supprimer** pour l’ancienne entrée et arrêtez la commande sur ce PC. |
| *Mettez d’abord ce serveur à jour.* | Le PC ne peut pas obtenir la version de votre serveur, car GitHub n’en propose qu’une plus récente. Mettez le serveur à jour, et le PC pourra suivre. |
| *La mise à jour vers Vibe 1.0.70 n’a pas fonctionné. Cliquez sur Mettre à jour pour réessayer.* | Il continue d’aider entre-temps. Si vous ne cliquez pas sur **Mettre à jour**, il réessaie de lui-même un jour plus tard. |

Sur le PC lui-même, la page de Vibe Worker peut aussi dire ceci :

| Sur le PC | Que faire |
|---|---|
| *Un administrateur a supprimé cet ordinateur.* | Cliquez sur **Redemander** s’il doit aider de nouveau, et approuvez-le. |
| *Vibe a été configuré à nouveau, ou un autre ordinateur se fait passer pour lui.* | Avez-vous configuré le serveur à neuf, sans sauvegarde ? Alors cliquez sur **Redemander** et approuvez le PC. Sinon, ne cliquez pas : cherchez d’abord quel ordinateur répond là. |
| *Vibe ne reconnaît plus cet ordinateur.* | Le serveur a sans doute été restauré à partir d’une sauvegarde d’avant l’approbation de ce PC. Cliquez sur **Redemander** et approuvez-le. |
| *Un autre ordinateur utilise la même association. Ce disque a-t-il été copié ?* | Deux PC disent être le même, le plus souvent parce que le disque de l’un a été copié sur l’autre. Cliquez sur **Associer à nouveau cet ordinateur** sur le PC qui le dit, et approuvez-le. |

## En arrière-plan ou à côté de l’horloge {#background}

Le programme d’installation demande comment Vibe Worker doit fonctionner. Vous pouvez changer cela plus tard sur sa page, sous **Paramètres**.

- **Comme service en arrière-plan : aide dès le démarrage de Windows**. Personne n’a besoin d’ouvrir une session. C’est le bon choix pour la plupart des PC.
- **Comme application à côté de l’horloge : aide seulement quand votre session est ouverte**. Choisissez ceci si la carte graphique ne fonctionne qu’ainsi. La page le dit quand c’est le cas.

Si un administrateur change cela alors que la session de la personne qui l’a configuré n’est pas ouverte, rien ne change pour l’instant : la page dit que l’autre façon attend que cette personne ouvre sa session et l’autorise. Si cette personne n’est pas connue, relancez le programme d’installation de Vibe Worker et choisissez là.

Dans les deux cas, une icône s’affiche à côté de l’horloge. Windows peut la cacher derrière la petite flèche. Double-cliquez dessus pour ouvrir la page, ou faites un clic droit pour afficher son menu. Ce menu est en anglais : avec *Pause*, Vibe Worker cesse d’aider pour l’instant, et avec *Go on*, il aide de nouveau. Si l’icône n’est pas là, ouvrez **Vibe Worker** depuis le menu Démarrer.

Toute personne devant le PC peut voir la page et cliquer sur **Mettre en pause**. La personne qui l’a configuré peut aussi changer le reste, en l’ouvrant depuis le menu Démarrer. Un administrateur de ce PC le peut également : il fait un clic droit sur l’icône et choisit *Change settings…*. Si le programme d’installation a demandé le mot de passe d’un autre compte, la personne qui l’a configuré est celle dont la session Windows était ouverte.

## Mises à jour {#updates}

Vibe Worker suit votre serveur. Une fois le serveur mis à jour, chaque PC télécharge la même version depuis GitHub et l’installe quand il ne convertit aucun film. Windows ne demande rien.

- Sur un serveur installé avec le programme d’installation Windows, l’option pour cela est **Installer automatiquement les mises à jour**, sur la page **Administration → Mises à jour**. **Rechercher automatiquement les nouvelles versions** doit y être activée aussi.
- Sur tous les autres serveurs, c’est **Mettre à jour automatiquement les autres ordinateurs**, sous **Autres ordinateurs**.
- Si l’une d’elles est désactivée, cliquez sur **Mettre à jour** à côté du PC.

Sur un PC très lent, l’icône peut rester absente après une mise à jour, jusqu’à ce que quelqu’un ouvre de nouveau une session. Ouvrir **Vibe Worker** depuis le menu Démarrer la fait revenir aussitôt.

## La mémoire qu’il utilise {#memory}

| Ce que fait le PC | Mémoire |
|---|---|
| Il attend des films | environ 100 Mo |
| Chaque film Full HD | environ 0,4 Go |
| Un film 4K HDR | 0,9 Go avec 4 cœurs de processeur, 1,1 à 1,3 Go avec 8 |

Un PC qui manque de mémoire ne reçoit aucun film pour lequel il n’y en a pas assez.

## Quand quelque chose change {#changes}

- **Un autre nom, un autre test :** cliquez sur **Renommer** ou **Tester à nouveau le matériel** sous **Autres ordinateurs**.
- **Une nouvelle carte graphique** est testée d’elle-même. En mode Avancé, elle reçoit sa propre entrée dans votre liste, et vous pouvez supprimer celle de l’ancienne carte. Si elle ne fonctionne pas en arrière-plan, relancez le programme d’installation de Vibe Worker : il cherche comment Windows la laisse travailler.
- **Le PC aidait déjà par une commande :** utilisez l’un ou l’autre, jamais les deux. Vibe Worker reçoit sa propre entrée à la fin de votre liste. Ce que vous aviez réglé à la main dans l’ancienne entrée n’est pas repris. Pour revenir à la commande, cliquez sur **Supprimer** sur la nouvelle entrée et passez l’ancienne de **Jamais** à **Automatiquement**.
- **Le serveur a une nouvelle adresse :** le PC le cherche de lui-même. Avec un serveur dans Docker, cliquez sur **Saisir l’adresse** sur le PC.
- **Le serveur a été configuré à neuf sans sa sauvegarde :** cliquez sur **Redemander** sur chaque PC et approuvez-le une fois. Avec la sauvegarde, il n’y a rien à faire.
- **Deux serveurs issus de la même sauvegarde :** n’en laissez tourner qu’un seul. Les PC ne peuvent pas les distinguer.
- **Un autre serveur :** cliquez sur **Changer de serveur** sur le PC. Si la page dit ensuite que l’ancien serveur n’a pas pu être informé, cliquez là-bas sur **Supprimer**.
- **Le PC ne doit plus aider :** désinstallez Vibe Worker dans les paramètres de Windows. Si vous supprimez aussi ses paramètres, il disparaît de la liste. S’il y est encore, cliquez sur **Supprimer**.

## Est-ce sûr ? {#safe}

- **Comparez les codes à chaque fois.** Un ordinateur que vous approuvez peut lire les films qu’il convertit et décide de l’aspect de leur image. Il ne reçoit ni comptes, ni paramètres, ni la bibliothèque.
- **Un ordinateur qui se fait seulement passer pour votre serveur** pourrait approuver lui-même le PC et utiliser sa puissance de calcul. Il n’obtient rien de votre vrai serveur. À la fin, regardez donc sous **Autres ordinateurs**. Si le PC n’y figure pas, cliquez sur **Il n’y est pas**.
- **Quelqu’un capable de détourner le trafic dans votre réseau domestique** pourrait se placer entre les deux. Seul un serveur ouvert avec `https://` l’empêche (voir [Réseau et HTTPS](help:admin-network)).

Quand vous demandez de l’aide, le fichier de **Administration → Activité et journaux → Télécharger les diagnostics** peut contenir des noms de films, de spectateurs et de vos ordinateurs. Relisez-le avant de le partager.
