---
title: Nouveautés de {{product}} {{version}}
version: 1.0.69
---

**Vibe Worker : un deuxième PC vous aide pour vos films · 1.0.69**

- **Vos films s’arrêtent pour charger parce que le PC ou le NAS sur lequel tourne Vibe est trop lent ? Un autre PC de la maison peut maintenant aider.** Quand un appareil ne peut pas lire un film tel quel, Vibe le convertit, et c’est beaucoup de travail. Avec le nouveau programme **Vibe Worker**, un PC sous Windows 10 ou 11 peut s’en charger à sa place, avec ou sans carte graphique. Il ne garde aucune copie de vos films.
- **Pas de deuxième PC ?** Alors vous n’avez rien à faire. Votre serveur répond désormais aux PC de la maison qui le cherchent.
- **Comment ajouter un PC.** Sur ce PC, ouvrez Vibe dans un navigateur en tant qu’administrateur et allez dans **Administration → Paramètres du serveur → Transcodage → Autres ordinateurs**. Sous **Ajouter un autre ordinateur**, téléchargez Vibe Worker et installez-le. Si Windows signale un éditeur inconnu, appuyez sur **Informations complémentaires**, puis sur **Exécuter quand même**. Sur la page qui s’ouvre, appuyez sur **Commencer**, puis sur **Se connecter** : elle affiche un code. Appuyez sur **Approuver** dans **Administration → Vue d’ensemble** si le code y est le même. Le serveur n’est pas trouvé, comme souvent avec Docker ? Appuyez sur **Saisir l’adresse**. L’article d’aide *Laisser d’autres ordinateurs aider* décrit toutes les étapes.
- **Il sait se faire discret.** Ce que vous faites sur ce PC passe d’abord. Si vous le souhaitez, il n’aide que quand personne n’utilise le PC. Sur batterie, il ne prend pas de nouveaux films, et **Mettre en pause** le laisse se reposer.
- **Il se met à jour avec votre serveur,** dès qu’il ne convertit aucun film. Si les mises à jour automatiques sont désactivées, appuyez sur **Mettre à jour** à côté du PC.
- **Votre serveur est un PC Windows ?** Le programme d’installation ajoute une règle au pare-feu pour que les autres PC de la maison puissent le trouver. Il vous avertit aussi quand d’autres personnes pourraient modifier le dossier où Vibe est installé, et en indique un plus sûr.
- **L’application pour téléphone 1.0.56** montre quand un PC demande à aider. Vous pouvez l’y approuver, et aussi ajouter des PC et les mettre à jour.
- **Bon à savoir.** Quand *Smart App Control* (Contrôle intelligent des applications) est activé, Windows peut refuser Vibe Worker. Un PC en veille ne peut pas aider. Si un PC se déconnecte pendant qu’il convertit un film, le film peut s’arrêter un instant, et jusqu’à 30 secondes sur un iPhone, un iPad ou une Apple TV. Dans une application Jellyfin, il peut se terminer par une erreur. Un PC aide déjà par une commande ? Il continue comme avant, mais n’utilisez jamais les deux sur le même PC.
- **Ce que nous n’avons pas pu essayer.** Le serveur et Vibe Worker tournaient toujours sur le même ordinateur, sans carte graphique, jamais sur deux vrais PC, et aucun film n’a été essayé sur un vrai téléphone ou téléviseur. Nous n’avons pas non plus essayé les ordinateurs portables sur batterie, les PC qui se mettent en veille ou redémarrent pendant une mise à jour, ni la première vraie mise à jour. En cas de problème, réglez **L’utiliser** sur *Jamais* pour ce PC ou désinstallez Vibe Worker : votre serveur convertit alors lui-même les films. Et dites-le-nous, s’il vous plaît.

**Moins de mémoire après les connexions · 1.0.68**

- **Vibe ne garde plus de mémoire après les connexions.** Cela concerne les serveurs sous Linux et dans Docker. Chaque mot de passe ou code PIN vérifié pouvait laisser un peu de mémoire occupée jusqu’au redémarrage du serveur, avec le temps jusqu’à environ 1 Go. Maintenant, il n’en reste presque rien.
- **Un nouveau mot de passe ou code PIN compte immédiatement.** Un appareil qui est justement en train de se connecter avec l’ancien est refusé lui aussi.
- **Vous n’avez rien à faire.** Les mots de passe, les codes PIN et les appareils connectés restent tels quels, et la connexion est aussi rapide qu’avant.

**Les films vont à l’ordinateur qui a le plus de marge · 1.0.67**

- **Cela concerne les foyers où plusieurs ordinateurs convertissent des films.** Avec un seul serveur et aucun autre ordinateur pour l’aider, les films sont convertis comme avant.
- **Vibe sait à quelle vitesse travaille chaque ordinateur.** Il teste chaque ordinateur qui aide, avec ses cartes graphiques et son processeur, ainsi que le réseau jusqu’à lui. Ensuite, il affine ces mesures au fil des films convertis. Un nouveau film va à l’ordinateur le mieux placé pour le convertir, et à un ordinateur trop lent pour lui seulement si aucun n’est assez rapide.
- **Un film trop lent change d’ordinateur, s’il le peut.** Quand un ordinateur prend du retard, un plus rapide continue le film. Tous les films ne peuvent pas changer d’ordinateur en cours de route, par exemple beaucoup de ceux qui ont un son surround ou qui sont en HEVC : un tel film reste où il est.
- **Cela fonctionne aussi en mode Basique.** Ouvrez **Administration → Paramètres du serveur → Transcodage** et cherchez **Autres ordinateurs** (l’ancien nom était *Machines de transcodage distantes*). Sous **L’utiliser**, choisissez quand chaque ordinateur doit aider : *Automatiquement*, *Seulement si serveur occupé* ou *Jamais*. En mode Basique, un ordinateur ne reçoit aucun film tant que vous n’avez pas choisi.
- **En mode Avancé, c’est votre liste qui décide, comme avant.** Si vous voulez que Vibe choisisse, réglez **Répartition de charge** sur *Automatique*.
- **Mettre en pause** laisse un ordinateur se reposer, par exemple pendant que quelqu’un y joue. Il ne reçoit plus de nouveaux films jusqu’à ce que vous appuyiez sur **Continuer**.
- **Transcodages simultanés max.** ne compte plus que ce que le serveur convertit lui-même. Quand il a atteint cette limite, d’autres ordinateurs peuvent encore prendre des films.
- **Mettez aussi à jour les autres ordinateurs.** Ceux qui ont une version plus ancienne continuent d’aider, mais Vibe ne peut pas tester leur vitesse et vous ne pouvez pas les mettre en pause.
- **L’application pour téléphone 1.0.55** montre la même chose : ce que fait chaque ordinateur, *L’utiliser* et *Mettre en pause*.
- **Ce que nous n’avons pas pu essayer.** Nous avons fait les essais avec trois programmes sur un seul ordinateur Linux et un réseau que nous avons ralenti nous-mêmes, et non avec de vraies cartes graphiques ni deux vrais PC. Si les films que convertit l’un de vos ordinateurs saccadent, réglez cet ordinateur sur *Jamais* et dites-le-nous.

**Des sous-titres juste après un saut · 1.0.66**

- **Sautez loin en avant et les sous-titres s’affichent en quelques secondes.** Il s’agit des sous-titres contenus dans un gros film que Vibe n’a pas encore lu jusqu’au bout. Quand un tel film passait depuis un moment, Vibe ne cherchait de nouvelles lignes que toutes les 10 secondes : après un saut, elles pouvaient mettre 20 secondes ou plus à apparaître. Maintenant, il les cherche dès que vous arrêtez de sauter : sur les téléviseurs Samsung, LG et Hisense et dans un navigateur. Dans nos essais, le premier sous-titre est apparu 2 à 7 secondes après le saut, au lieu de 9 à 24.
- **L’application pour téléphone 1.0.54** fait de même, sur les téléphones et sur Android TV, Fire TV et Apple TV. Les sous-titres que vous activez en cours de film s’y affichent aussi en quelques secondes.
- **Ce que nous n’avons pas pu essayer.** Nous avons fait les essais dans Chrome, réglé comme un téléviseur Samsung, et non sur un vrai téléviseur ou téléphone.

**Des sous-titres qui s’affichent tout de suite · 1.0.65**

- **Les sous-titres contenus dans un film ne mettent plus des minutes à apparaître.** Vibe les retenait souvent jusqu’à ce que tout le film soit lu, ce qui prend du temps avec un gros fichier sur un NAS. Maintenant, chaque ligne s’affiche dès que Vibe l’a lue : sur les téléviseurs Samsung, LG et Hisense, dans un navigateur, et dans les applications pour téléphone et TV.
- **À la reprise aussi.** Quand vous reprenez un film au milieu, Vibe lit d’abord les 20 minutes qui suivent, au lieu de tout ce qui précède. Dans notre essai, avec un film dont la lecture du fichier prend 45 secondes, le premier sous-titre est apparu après 3 secondes au lieu de 47.
- **Et aussi quand vous sautez loin en avant ou activez les sous-titres en cours de film,** sur ces téléviseurs et dans un navigateur. Dans l’application pour téléphone et sur Android TV, Fire TV et Apple TV, cela peut encore prendre du temps.
- **Ce qui ne change pas.** Chromecast, Roku, DLNA, les applications Jellyfin et le lecteur Vibe sur Android chargent le sous-titre d’un seul bloc : il n’y apparaît donc toujours qu’une fois le film lu. Les films d’un fournisseur IPTV sont lus uniquement depuis le début.
- **Ce que nous n’avons pas pu essayer.** Nous avons fait les essais dans Chrome, réglé comme un téléviseur Samsung, et non sur un vrai téléviseur.

**Des films qui surmontent une coupure de connexion · 1.0.64**

- **Un film continue quand une machine distante se déconnecte.** Quand la connexion avec un autre ordinateur qui convertit pour Vibe est coupée, cet ordinateur continue de convertir pendant deux minutes au plus, et la lecture se poursuit avec ce qui est déjà prêt. Si l’ordinateur ne revient pas, la machine suivante de votre liste prend le relais. Il faut la nouvelle version des deux côtés : mettez d’abord à jour le serveur, puis les machines distantes.
- **Certains films s’arrêtent une fois, un court instant.** Tous les films ne peuvent pas changer d’ordinateur en cours de route, par exemple beaucoup de ceux qui ont un son surround ou qui sont en HEVC. Un tel film redémarre de lui-même au même endroit, avec le même son et les mêmes sous-titres. Sur un iPhone, un iPad ou une Apple TV, cela peut prendre jusqu’à 30 secondes. Sur Android, le lecteur Vibe affiche à la place son écran d’erreur : choisissez *Lire avec le lecteur standard* pour continuer. Dans une application Jellyfin, le film peut se terminer par une erreur.
- **Une carte graphique défaillante ne gâche plus les films suivants.** Vibe la met de côté, continue avec vos autres cartes ou le processeur, et la teste à nouveau de lui-même jusqu’à ce qu’elle fonctionne. **Administration → Paramètres du serveur → Transcodage** indique de quelle carte il s’agit et depuis quand.
- **La bonne carte sur un PC qui en a deux.** Sous Windows, une carte NVIDIA installée à côté d’une autre carte graphique est maintenant reconnue et peut être utilisée. Si Vibe convertit déjà avec l’autre carte, ouvrez **Administration → Paramètres du serveur → Transcodage** et, sous **Détection du matériel**, appuyez sur **Utiliser** sur la carte NVIDIA, puis sur **Enregistrer les modifications**. Vibe remarque de lui-même les nouvelles cartes et les nouveaux pilotes, à son démarrage et toutes les six heures.
- **Jusqu’à 12 films à la fois sur les cartes NVIDIA** au lieu de 8, pour l’ensemble du PC.
- **Un réseau lent ne passe plus pour un ordinateur lent.** Quand un film arrive lentement jusqu’à une machine distante, Vibe ne passe plus pour rien à un réglage plus rapide.
- **Les sauts avec une connexion lente.** Dans un navigateur, l’image pouvait rester figée après deux sauts rapides. Désormais, le film reprend au bout de quelques secondes.
- **Associer une machine distante** n’est possible que pour un administrateur connecté à son compte. Un script ne peut plus le faire avec une clé API. Les machines déjà associées continuent de fonctionner.
- **Installation sous Windows.** Quand Vibe n’est pas installé dans Program Files, seuls les administrateurs peuvent désormais modifier son dossier, y compris en mode application de la zone de notification. Sur un disque sans autorisations, comme exFAT, ce n’est pas possible : l’application de la zone de notification ne s’y met plus à jour toute seule, et **Mettre à jour maintenant** demande une autorisation sur le PC. Pour l’éviter, désinstallez Vibe (en gardant vos données), puis réinstallez-le dans Program Files. Et quand votre dossier de données est un disque entier ou le dossier utilisateur complet de quelqu’un, comme `C:\Users\Anna`, la désinstallation ne le supprime jamais.
- **Ce que nous n’avons pas pu essayer.** Nous avons testé cela avec des films créés pour les essais, dans Chrome, et sur des ordinateurs Linux et Windows sans carte graphique. Rien de ce qui concerne les cartes graphiques n’a donc été essayé sur une vraie carte. Nous n’avons pas non plus essayé les iPhone, les téléviseurs, les Roku ni les applications Jellyfin.
- **L’application pour téléphone 1.0.53** indique sur sa page de transcodage quelle carte graphique est mise de côté.

**Des sous-titres et un son qui correspondent au fichier · 1.0.63**

- **Un film ou un épisode que vous avez modifié est lu avec les pistes qu’il contient maintenant.** Quand un outil retirait des sous-titres d’un fichier, ou quand vous remplaciez le fichier, Vibe continuait à proposer les anciens sous-titres jusqu’à l’analyse suivante, et ils ne se chargeaient pas. Désormais, Vibe remarque le changement quand vous appuyez sur **Lecture** et relit d’abord le fichier. Le son ou les sous-titres que vous aviez choisis sont retrouvés. S’ils n’y sont plus, vos réglages de langue décident.
- **Un film encore en cours de copie quand Vibe l’a analysé** peut être lu dès que la copie est terminée, sans nouvelle analyse.
- **Certaines choses attendent toujours l’analyse suivante :** DLNA et Play To, ainsi que les chansons et les clips musicaux que vous avez modifiés. Pour le faire maintenant, appuyez sur **Analyser** à côté de la bibliothèque dans **Administration → Bibliothèques**.
- **La reprise d’un téléchargement ou d’une lecture directe fonctionne avec tous les fichiers.** Avec environ 1 fichier sur 2 000, tout recommençait au début.

**Les films et séries supprimés quittent aussitôt votre bibliothèque · 1.0.62**

- **Ce que vous supprimez dans Radarr ou Sonarr se voit aussitôt dans Vibe.** Quand vous supprimiez un film dans Radarr ou une série dans Sonarr, Vibe pouvait échouer en recevant le message, et le titre restait jusqu’à l’analyse complète suivante. Désormais, Vibe vérifie tout de suite le dossier de ce titre et retire le titre si ses fichiers ont disparu. Si vous avez gardé les fichiers, le titre reste.
- **Les titres supprimés encore affichés** partent avec la prochaine analyse complète, lancée toutes les 6 heures sauf si vous avez changé ce réglage. Pour le faire maintenant, appuyez sur **Analyser** à côté de la bibliothèque dans **Administration → Bibliothèques**.

**Correctifs de sécurité · 1.0.61**

- **Des corrections issues d’une vérification complète du code de Vibe.** Nous vous recommandons de faire la mise à jour. Voici ce que vous pouvez remarquer.
- **Sous-titres, paroles et descriptions de livres à côté de vos fichiers.** Vibe les lit uniquement dans les dossiers qu’il sert. Un fichier qui est en réalité un lien vers les données de Vibe ou vers des fichiers du système est ignoré.
- **Connexion.** Les demandes de connexion ont une taille limite. Dans les applications Subsonic, des mots de passe erronés envoyés depuis une adresse ne vous bloquent plus partout. Une approbation Quick Connect pas encore utilisée prend fin quand vous changez de mot de passe.
- **TV en direct.** Un flux direct respecte les horaires de visionnage et la limite de flux, et s’arrête à la fin des horaires. L’adresse du guide indiquée dans une playlist doit être une adresse web, et les playlists de plus de 256 Mo ou les guides de plus de 2 Go sont refusés.
- **Découvrir** n’indique un titre comme disponible que si vous pouvez l’ouvrir. Les profils enfants qui ne peuvent rien demander n’ont plus Découvrir.
- **Lecture sur vos appareils.** Seuls la personne qui regarde et les administrateurs voient ce que lit un téléviseur ou une enceinte. Les autres voient que l’appareil est utilisé.
- **Application pour téléphone 1.0.52.** Un lien ne peut plus changer l’adresse d’un serveur enregistré dans l’application. Si votre serveur a changé d’adresse, ajoutez vous-même la nouvelle.

**Auto s’arrête moins souvent sur un serveur lent · 1.0.60**

- **Auto sait quand c’est le serveur qui est lent.** Quand le serveur convertissait un film un peu plus lentement que la lecture, Auto accusait votre connexion, jetait ce qui était déjà chargé et changeait sans cesse de résolution. Désormais, il attend un moment quand un réglage plus rapide est sur le point d’arriver. Si rien ne rend le serveur plus rapide, il baisse d’un cran et garde ce qui est chargé. Dans notre test, l’image est restée figée 1,3 seconde pendant les quatre premières minutes, au lieu de 11 à 25. Cela fonctionne dans un navigateur et dans les apps TV pour Samsung, LG et Hisense.
- **Le message dit pourquoi.** Par exemple *"Qualité abaissée à 720p car le serveur convertit trop lentement"*. Avant, il accusait toujours la connexion.
- **Le film suivant démarre plus souvent comme il faut.** Quand Auto quitte une résolution parce que le serveur était trop lent, Vibe s’en souvient, et les films suivants du même type démarrent avec ce que le serveur peut tenir, y compris dans les apps pour téléphone et TV. Une connexion lente ne compte pas.
- **Remonter prend plus de temps.** Après une telle baisse, Auto attend que le serveur ait eu largement de la marge pendant cinq minutes de film. Sur un serveur deux fois trop lent pour le film, le premier film reste encore longtemps figé ; pour le suivant, les arrêts sont bien plus courts.

**Des clés API qui restent à leur place · 1.0.59**

- **Une redirection n’emporte plus la clé.** Quand l’adresse d’un service de vos paramètres redirige vers un autre serveur, celui-ci ne reçoit plus la clé API du service. Cela vaut pour Radarr, Sonarr, Lidarr, Readarr, Bazarr, Gotify, Anthropic, Gemini, ElevenLabs, OpenSubtitles, Subs.ro, Schedules Direct et IntroDB. Une adresse qui passe seulement de http à https, avec le même nom, fonctionne comme avant.
- **L’erreur dit où mène l’adresse.** Elle indique le serveur vers lequel l’adresse redirige, pour que vous puissiez saisir celle à laquelle le service répond directement. Si vous voyez cette erreur après la mise à jour, ce serveur a peut-être reçu la clé auparavant : créez-en une nouvelle dans le service concerné.
- **Plugin d’exemple pour Jellyfin, Emby et Plex.** Le même correctif se trouve dans la version 1.0.1 d’Other media servers. Il ne fait pas partie de cette mise à jour : si vous avez installé ce plugin, installez la nouvelle version depuis le code source de Vibe.

**Des films qui continuent même quand le serveur est occupé · 1.0.58**

- **Les films se font de la place.** Quand un film démarre, saute à un autre moment ou est sur le point de s’arrêter, les autres conversions qui ont déjà beaucoup d’avance se mettent un moment en pause. Le film qui a besoin du serveur en profite davantage, et la lecture des autres continue avec ce qui est déjà prêt.
- **Un réglage plus rapide pour les films convertis trop lentement.** Quand le processeur ne peut pas convertir un film au rythme de la lecture, Vibe continue avec un réglage plus rapide, ou démarre ainsi le film suivant du même type. L’image reste presque la même, et vous n’avez rien à activer.
- **Ensuite, une image plus petite.** Si cela ne suffit pas, l’image est réduite, mais jamais en dessous de 360p. Dans Chrome, Edge et les navigateurs similaires, cela peut arriver au milieu d’un film, avec Original ou une qualité que vous avez choisie ; partout ailleurs, le film suivant du même type démarre avec une image plus petite. Avec Auto, c’est toujours le lecteur qui choisit la résolution, souvent avant que le serveur n’intervienne, et Vibe peut avoir besoin de quelques minutes d’un film pour en apprendre quelque chose.
- **Vibe retient ce que votre serveur peut faire.** Les films suivants du même type démarrent avec ce qui a fonctionné, et Raison, dans Statistiques pour les geeks, le dit quand cela signifie une image plus petite. Quand le serveur a largement de la marge, ils démarrent de nouveau avec une image plus grande. Un redémarrage ou un changement des réglages de transcodage efface tout cela.
- **Administration → Vue d’ensemble dit ce qui est lent.** Elle signale un film passé à un réglage plus rapide ou à une image plus petite, un disque ou un partage réseau trop lent, et la 4K HDR trop lourde pour le processeur.
- **La détection du matériel ne bloque plus le serveur.** La lecture des films continue pendant que Vibe cherche les cartes graphiques, même quand l’un des outils interrogés ne répond pas.
- **App du téléphone 1.0.51.** Administration → Vue d’ensemble affiche ces notes dans votre langue.

**Des films plus fluides et une radio qui ne tourne plus en rond · 1.0.57**

- **Une autre copie est lue au lieu d’une conversion.** Quand un film a plusieurs fichiers et que votre appareil ne peut pas lire le meilleur tel quel, Vibe lit maintenant une copie équivalente qu’il peut lire : le même montage, avec votre langue et vos sous-titres, et un son avec autant de canaux. La lecture démarre plus vite et ne coûte presque rien au serveur. Sur un écran 4K, une copie 1080p est jugée suffisante ; choisissez 4K · 40 Mbit/s dans le menu de qualité pour que le fichier 4K soit converti malgré tout.
- **Un saut ne fait plus recommencer la conversion.** Pendant que vous regardez, Vibe garde les parties du film déjà converties. Si vous revenez à l’une d’elles, elle est lue tout de suite, et la conversion reprend à la première partie qui manque.
- **Les conversions surmontent seules les ennuis.** Quand un autre ordinateur qui convertit pour Vibe se déconnecte, qu’un partage réseau disparaît une minute ou deux ou que le disque des vidéos converties est plein, le film reprend dès que possible. Administration → Vue d’ensemble signale quand ce disque est plein.
- **Les conversions font aussi une pause sous Windows.** Dès qu’environ 3 minutes sont prêtes d’avance, la conversion se met en pause, comme elle le faisait déjà sur les autres systèmes, et votre PC se repose. En contrepartie, un saut de plus de 3 minutes environ prend à peu près 2 secondes ou plus, et la carte graphique et le fichier du film restent utilisés tant que vous regardez.
- **La radio et Sans fin ne tournent plus sur les mêmes morceaux.** Les artistes passent maintenant chacun leur tour : vous en entendez bien plus. Quand tout ce qui convient a été joué, la musique continue avec ce que vous avez entendu il y a le plus longtemps. Et quand vous rouvrez le lecteur, une radio continue dès que vous appuyez sur Lecture.
- **Chaque copie reçoit son propre sous-titre.** Quand un titre a plusieurs fichiers, la tâche Télécharger les sous-titres manquants trouve maintenant celui qui correspond à chacun, et ne télécharge plus le même une nouvelle fois.
- **L’app du téléphone 1.0.50** lit une autre copie de la même façon, sur les téléphones, Android TV et Fire TV. De plus, après un saut, un Chromecast en pause reste en pause.
- **Pas de nouveau téléchargement pour Mac pour le moment.** À partir de cette version, le serveur est proposé pour Windows, Linux et Docker ; la 1.0.56 reste la dernière pour Mac.

**Des menus lisibles sur la TV · 1.0.56**

- **Des listes en grand sur la TV.** Sur les TV Samsung, LG et Hisense, Genre, Année, le tri et toutes les autres listes déroulantes ouvrent maintenant une grande liste au centre de l'écran, placée sur votre choix actuel. Avant, la TV les dessinait en une fine bande dans un coin, avec les choix coupés. OK choisit et Retour ferme ; la télécommande à pointeur de LG et le téléphone utilisé comme télécommande fonctionnent aussi.
- **Les appuis rapides arrivent au bon endroit.** Les boîtes de dialogue s'affichent maintenant d'un coup sur la TV. Un appui juste après l'ouverture pouvait se déplacer dans la page derrière.

**Correctifs des apps du téléphone et de la TV · 1.0.55**

- **App du téléphone 1.0.49 : moins de plantages et de blocages.** Les apps du téléphone et de la TV passent à React Native 0.88.2, qui corrige plusieurs plantages et blocages rares sur iPhone et Android, ainsi que la dernière ligne d'un texte qui disparaissait sur Android 15 et versions ultérieures.
- **Base Docker plus récente.** L'image Docker est construite sur la dernière mise à jour de son image de base Node.js.

**Mise à jour de l'app du téléphone · 1.0.54**

- **App du téléphone 1.0.48 : composants mis à jour.** La navigation, les notifications, le stockage sécurisé et la gestion du clavier de l'app passent à leurs dernières versions. Rien ne change dans votre façon d'utiliser l'app, et le serveur fonctionne comme avant.

**Import plus rapide des guides TV · 1.0.53**

- **Les guides TV se chargent plus vite.** Vibe lit les gros guides XMLTV plusieurs fois plus vite qu'avant.
- **Des accents corrects dans plus de guides.** Vibe respecte maintenant l'encodage de texte indiqué par le fichier du guide : les guides dans d'anciens encodages comme ISO-8859-1 affichent bien leurs accents. Si les accents d'un guide s'affichent mal après cette mise à jour, le fichier indique un mauvais encodage : demandez à son fournisseur de le corriger.

**Composants mis à jour · 1.0.52**

- **Des briques plus récentes.** Le serveur web (Fastify), sa gestion des fichiers envoyés et la navigation entre les pages du site web (React Router) reçoivent leurs derniers correctifs. Rien ne change dans votre façon d'utiliser Vibe ; les apps du téléphone et de la TV restent les mêmes.

**Plus d’applications Jellyfin : applications pour téléphone, musique et TV en direct · 1.0.51**

- **Les applications Jellyfin officielles pour téléphone et le site web de Jellyfin.** Avec Administration → Applications Jellyfin activé, Jellyfin pour Android, Jellyfin Mobile pour iOS et le site web de Jellyfin à /jellyfin/web fonctionnent désormais avec Vibe, en plus d’Android TV et de Swiftfin. Vibe télécharge le site web la première fois que vous activez la fonction ; Administration → Applications Jellyfin affiche la progression, et vous pouvez l’installer depuis un fichier quand le serveur n’a pas accès à Internet. Findroid, Streamyfin et Infuse devraient aussi fonctionner.
- **La musique dans les applications Jellyfin.** Albums, artistes, morceaux, genres et playlists, avec les paroles, des Instant Mix depuis la radio de Vibe, et des playlists que vous pouvez créer et modifier. Chaque lecture n’est comptée qu’une fois et remonte dans votre historique et vers Last.fm ou ListenBrainz, comme dans Vibe. Android Auto fonctionne via Jellyfin pour Android.
- **La TV en direct dans les applications Jellyfin.** Les chaînes dans l’ordre que vous avez choisi, avec vos favorites, le guide, et des chaînes lues via le partage de tuners de Vibe. Enregistrez une émission ou toute une série (elle devient une règle d’enregistrement Vibe) et regardez vos enregistrements, regroupés par série.
- **Passer l’intro, aperçus dans la barre de lecture, recherche et son surround.** Les applications Jellyfin reçoivent les boutons de Vibe pour passer le générique de début et de fin, des miniatures quand vous vous déplacez dans la vidéo, la recherche de personnes et de TV en direct, des filtres pour chaque bibliothèque, et le son surround transmis tel quel quand un film doit être converti.
- **Les règles de Vibe s’appliquent toujours partout.** L’accès aux bibliothèques, les limites et tags du contrôle parental, les horaires de visionnage, les autorisations de TV en direct et d’enregistrement et les limites de flux fonctionnent de la même façon dans les applications Jellyfin. Le nouvel article du Centre d’aide « Utiliser les applications Jellyfin avec Vibe » explique comment le mettre en place.

**Applications Jellyfin, tags et horaires du contrôle parental · 1.0.50**

- **Utilisez les applications Jellyfin avec Vibe.** Activez Administration → Applications Jellyfin (désactivées par défaut) et Jellyfin pour Android TV et Swiftfin peuvent se connecter, parcourir et lire vos films et séries. Les comptes se connectent avec leur mot de passe. Les profils, et les comptes avec connexion en deux étapes ou authentification unique, utilisent Quick Connect : approuvez le code sur la page /link de l’application web Vibe. Les limites du contrôle parental s’appliquent comme dans Vibe. C’est une solution d’attente pour utiliser les applications Jellyfin à côté des applications Vibe ; les applications mobiles officielles de Jellyfin, ainsi que la musique et la TV en direct dans les applications Jellyfin, viendront dans de prochaines mises à jour.
- **Contrôle parental par tags et par horaires.** Dans Administration → Utilisateurs, chaque utilisateur et profil peut avoir des Tags bloqués et des Tags autorisés, comparés aux genres : les titres bloqués sont masqués et ne se lisent jamais. Des Horaires de visionnage fixent les jours et heures où la lecture peut commencer. En dehors, on peut toujours parcourir, mais rien ne se lit.
- **Bibliothèques de clips musicaux.** Un nouveau type de bibliothèque, Clips musicaux, regroupe les vidéos par artiste. Les pages d’artiste ont une rangée Clips musicaux, un titre peut ouvrir son clip avec Regarder le clip, et l’Accueil a Clips ajoutés récemment.
- **Serveur Vibe pour Mac.** Un téléchargement macOS fait maintenant tourner le serveur sur les Mac Apple Silicon et Intel, en plus de Windows et Linux. Il utilise FFmpeg de Homebrew.
- **App mobile 1.0.47 :** elle affiche les bibliothèques de clips musicaux, les clips d’un artiste et le clip d’un titre. Ses écrans d’administration permettent de définir les tags bloqués et autorisés et les horaires de visionnage des utilisateurs et des profils.

**Statistiques et qui a lu quoi · 1.0.49**

- **Voyez les titres likés des autres.** Chacun garde sa propre liste et peut désormais ouvrir celle des autres dans Playlists → Partagées, sous un nom comme Titres likés par Ana. Seuls les likes de son propriétaire la modifient.
- **Qui a lu quoi dans l’activité récente.** Les administrateurs voient qui a commencé à regarder ou écouter quoi, et sur quel appareil, par exemple Ana started watching The Bear · S1E1 on iPad. La musique apparaît une fois par personne et par demi-heure pour ne pas masquer le reste.
- **Cette semaine.** Administration → Vue d’ensemble et Activité ont un résumé Cette semaine par personne : temps regardé et écouté, lectures et le plus lu. Une fois par semaine, le résumé est aussi ajouté à l’activité récente.
- **Des statistiques comme Plex.** Administration → Statistiques affiche les lectures par jour réparties entre musique, films, séries et TV en direct, les titres préférés de chacun et les films, séries et artistes les plus lus.
- **Radarr et Sonarr en un clic.** Administration → Radarr / Sonarr propose Configurer le webhook. Les nouveaux téléchargements relancent l’analyse du seul dossier du titre, ils apparaissent en quelques secondes.
- **Taille des journaux limitée.** vibe.log tourne à 10 Mo et garde 3 anciennes copies. La tâche de nettoyage supprime les vieux rapports de plantage, et les journaux Docker sont plafonnés.
- **App mobile 1.0.46 :** un onglet Musique dans la barre du bas remplace Ma liste, qui passe dans Plus. Elle affiche aussi en lecture seule les titres likés des autres, ouvre le film, la série ou l’épisode quand vous touchez son image dans le carrousel d’Accueil et corrige la barre du bas qui disparaissait après un film, une série ou la TV en direct.

**Une musique qui reprend où vous l’avez laissée · 1.0.48**

- **App mobile 1.0.45 : la lecture en cours s’ouvre en plein écran.** Lancez un morceau, un album, une playlist ou la radio et la lecture en cours s’affiche en plein écran, sur le site aussi. La musique lancée depuis la voiture ou une télécommande joue sans l’ouvrir.
- **Reprenez où vous en étiez.** Le lecteur de musique retient sur chaque appareil votre file d’attente, le morceau et l’endroit où vous étiez, pendant 30 jours. Rouvrez l’app et touchez Lecture pour continuer.
- **Importez des playlists sur votre téléphone.** Plus → Importer des playlists récupère vos playlists YouTube, Plex, un lien Deezer ou YouTube ou un fichier d’export, directement sur le téléphone. Spotify et Tidal ouvrent la page d’import du site.

**Accueil musique et nouvelles listes Fait pour vous · 1.0.47**

- **App mobile 1.0.44 : la bibliothèque musicale s’ouvre sur l’accueil.** Vos playlists d’abord, puis la radio : touchez Fête, Sport, Détente ou une autre ambiance et la musique démarre aussitôt, ou ouvrez Mélanger pour choisir le rythme et la décennie. Quelques grands genres suivent, avec Plus de genres et Chercher un genre pour aller plus loin. La page Radio séparée disparaît ; le bouton Radio de la lecture en cours ouvre Mélanger, et la voiture a un dossier radio par ambiance et genre.
- **Téléchargements classés par bibliothèque.** Téléchargements a un bouton par bibliothèque (Musique, Films, Séries…), les séries sont regroupées par émission, et les playlists et albums téléchargés auparavant réapparaissent en entier au lieu de morceaux isolés.
- **Nouveautés redevient de la musique récente.** La liste ne contient plus que des morceaux sortis ces 90 derniers jours, et Ajouts récents devient sa propre playlist de la musique ajoutée au serveur cette semaine. La carte d’albums s’appelle désormais Nouveautés à demander.
- **Mixes par genre et classements dans Fait pour vous.** Chaque lundi : mixes Latino, Hip-hop et rap, Manele et Roumain, plus un pour chaque grand genre bien fourni. Chaque vendredi : Top 100 États-Unis, Royaume-Uni et Roumanie et Top mondial, faits des morceaux de votre serveur, avec une liste de ce qui manque à demander. Les administrateurs choisissent les pays dans les réglages musique.

**Une radio toujours renouvelée · 1.0.46**

- **La radio ne rejoue plus les mêmes morceaux dans le même ordre.** Les morceaux écoutés la semaine dernière restent hors de la radio tant qu’il y a autre chose à jouer, et la radio choisit parmi les morceaux qui conviennent le mieux au lieu de toujours prendre le même. Chaque radio, y compris les radios par genre, garde le style et l’énergie de son début.
- **App mobile 1.0.43 : un lecteur de musique plus simple.** Le DJ, Votre DJ et Automix sont désormais sur le web uniquement. Sur le téléphone, les morceaux s’enchaînent en fondu sur 5 secondes par défaut (désactivé ou de 1 à 12 secondes dans Fondu enchaîné), les albums joués dans l’ordre s’enchaînent sans blanc, et passer un morceau dès le début compte contre lui dans la radio.
- **La nouvelle musique est analysée après chaque scan.** La musique ajoutée par un scan de bibliothèque est analysée pour la radio et le DJ environ une minute plus tard, et les réglages musique de l’administration indiquent la part de la bibliothèque déjà analysée.

**Téléchargements hors ligne et améliorations DJ · 1.0.45**

- **Les téléchargements fonctionnent en mode avion (app mobile 1.0.42).** Les films, épisodes et musiques téléchargés ne bloquent plus sur les intros cinéma, les chemins iOS déplacés après mise à jour ou les requêtes réseau en arrière-plan hors ligne. L’audio converti utilise désormais un conteneur M4A standard à démarrage rapide, et le passage en mode avion bascule immédiatement en mode hors ligne.
- **Transitions DJ plus précises.** Le DJ web prend en charge un décalage harmonique subtil de ±1–2 demi-tons et un égaliseur 3 bandes pour dégager les médiums lors des échanges de basses, revérifie les chevauchements après un ajustement manuel et aligne la limite mobile à 6 %. L’analyse v6 ajoute des densités pondérées par le volume, le RMS par fenêtre, le swing en doubles-croches et des sections vérifiées par récurrence.

**Transitions DJ · 1.0.44**

- Le DJ vérifie si les voix, les basses ou les rythmes se gênent pendant la transition. Il peut déplacer le point de mixage ou passer rapidement au morceau suivant. La limite de tempo par défaut est de 6 %, même à mi-tempo ou au double du tempo.
- L’analyse des morceaux existants se fait par lots. Passez à la version 1.0.41 sur mobile ou TV pour conserver ces vérifications après un changement de point de mixage.

**Films et CarPlay · 1.0.43**

- Sur Samsung TV et sur mobile, les nouveaux films démarrent au début même si plusieurs minutes sont déjà en mémoire. La reprise conserve votre position. Si un saut a déjà été enregistré, choisissez une fois de recommencer au début.
- **iOS / Android 1.0.40.** Dans CarPlay, utilisez la lecture aléatoire et la répétition sur l’écran de lecture. Vous pouvez répéter tous les morceaux, un seul ou aucun. Touchez Plus pour varier le mix ou lancer la radio.

**Sets et transitions DJ · 1.0.42**

- **iOS / Android 1.0.39.** Dans Bibliothèque → Votre DJ, lancez un set comme Format libre ou Fête express. Touchez la carte pour modifier les transitions ou le bouton de lecture pour lancer le mix proposé.
- Le mode automatique varie les fondus et les relais même si le rythme est mal détecté. Le mode énergique utilise un relais court si la synchronisation est incertaine. Les coupures rapides restent sur la mesure prévue.

**Téléchargements de musique et CarPlay dans la version 1.0.41**

- **Application mobile et TV 1.0.38.** Retrouvez vos playlists musicales et celles que l’on partage avec vous sous Musique → Playlists. Sur votre téléphone, ouvrez une playlist téléchargée pour la lire dans l’ordre ou en mode aléatoire, ou la supprimer en une fois. Les morceaux présents dans une autre playlist ou un autre album téléchargé sont conservés.
- **Pochettes hors connexion.** L’application retrouve les pochettes après une mise à jour et recherche celles qui manquent lorsque les téléchargements sont autorisés. Si une ancienne playlist apparaît sous forme de morceaux séparés, touchez Tout télécharger dans la playlist d’origine pour les regrouper. Les téléchargements terminés sont réutilisés.
- **CarPlay.** L’accueil affiche les playlists, des suggestions de morceaux et les téléchargements. Pendant un mix DJ, vous pouvez aimer ou signaler comme endommagé le morceau que vous entendez, même pendant une transition.

**Musique et mix DJ dans la version 1.0.40**

- **Des mix plus variés.** Sur le téléphone, laissez le DJ choisir le premier titre pour qu’il puise dans toute la bibliothèque musicale disponible. Le DJ tient toujours compte du tempo et de la tonalité. Vous pouvez aussi commencer par un favori ou un morceau précis.
- **Application pour téléphone et TV 1.0.37.** Le lecteur recherche les téléchargements après une mise à jour et peut lire le titre depuis le serveur si la copie locale ne s’ouvre pas et que vous êtes en ligne. Le mix immédiat conserve la transition prévue, y compris les coupes rapides. Quand l’écran est verrouillé, le DJ utilise aussi les signaux du lecteur audio pour synchroniser le mix.

**Des téléchargements d'IA qui aboutissent sous Windows dans la 1.0.39**

- **Beat This! et les sous-titres automatiques se téléchargent à nouveau.** Sur les PC Windows équipés de Bitdefender ou de Microsoft Defender, le téléchargement de l'environnement d'IA du modèle de rythme Beat This! (et du programme whisper pour les sous-titres automatiques) pouvait échouer avec « EPERM: operation not permitted ». L'antivirus vérifie un instant les nouveaux fichiers dès leur arrivée, et Vibe abandonnait au lieu d'attendre. Désormais il attend quelques secondes et termine le téléchargement. Si vous avez vu l'erreur, cliquez de nouveau sur Télécharger maintenant.

**Composants mis à jour dans la 1.0.38**

- **Des briques plus récentes.** La bibliothèque de streaming du lecteur web (hls.js) passe de 1.5 à 1.7, et le serveur web (Fastify) reçoit ses derniers correctifs. Rien ne change dans votre façon d'utiliser Vibe ; les apps du téléphone et de la TV restent les mêmes.

**De la musique téléchargée qui se lit, et des journaux plus clairs dans la 1.0.37**

- **Les titres téléchargés se lisent.** Un titre avec sa pochette intégrée échouait chaque fois que le serveur le convertissait pour un téléchargement : la musique téléchargée restait en erreur et ne se lisait pas. L'iPhone et l'iPad convertissaient aussi des titres sans perte (FLAC, WAV, AIFF) qu'ils lisent tels quels. Désormais un titre converti ne garde que le son, et avec l'app 1.0.36 les titres sans perte se téléchargent tels quels.
- **Les téléchargements séparent la musique des films (app 1.0.36).** L'écran Téléchargements a une section **Musique** et une section **Films et séries**. Un album ou une playlist enregistrés avec **Tout télécharger** tiennent sur une ligne, avec le nombre de titres téléchargés, et le retirer retire ses titres, sauf ceux qu'un autre album ou playlist enregistrés contient encore. Les titres n'affichent plus d'icône de film ni de qualité vidéo.
- **Des journaux qui montrent les deux côtés d'un problème.** Les lignes du journal du serveur sur la lecture nomment l'appareil avec son app et sa version, par exemple *Living room TV (androidtv 1.0.35)*. **Appareils** (Administration) affiche maintenant la version qu'exécute l'app, pas celle de sa connexion. L'app 1.0.36 du téléphone et de la TV envoie ses échecs de lecture et de téléchargement au journal du serveur, avec le compte, l'appareil et la version de l'app.

**La TV en direct qui trouve votre autre tuner dans 1.0.36**

- **Une chaîne démarre sur votre autre HDHomeRun quand le premier est plein.** Deux HDHomeRun peuvent donner des numéros différents à la même chaîne, par exemple l'un sur une antenne et l'autre sur le câble. Vibe ne considérait comme copies que les chaînes de même nom et de même numéro : quand tous les tuners d'un appareil étaient utilisés, il vous le disait, même si l'autre appareil avait des tuners libres. Désormais, une chaîne de même nom sur l'autre appareil est utilisée aussi. Quand cet appareil a deux chaînes de ce nom et qu'aucune n'a le même numéro, Vibe ne devine pas. Cela s'applique quand **Sources TV en direct avec les mêmes chaînes** (Paramètres du serveur) est sur **Secours**, la valeur par défaut. Les enregistrements suivent la même règle.
- **Le journal du serveur dit pourquoi aucun autre tuner n'a été essayé.** Quand tous les tuners sont utilisés et qu'aucune autre source n'a la chaîne, le journal en donne la raison : aucune chaîne de ce nom, deux, masquée, une source désactivée, ou **Séparées**.
- **Arrêter Vibe met fin aux chaînes qu'il garde réglées.** Une chaîne reste réglée quelques secondes après que vous avez arrêté de la regarder, pour y revenir instantanément. Quand Vibe s'arrêtait pendant ces secondes, il laissait le système d'exploitation mettre fin à cette chaîne. Désormais, Vibe met fin à ces chaînes avant de s'arrêter.

**Lecture plus fluide dans la version 1.0.35**

- **Télévision en direct, films et épisodes.** Quand le lecteur actualise la liste de lecture, le serveur conserve l’adresse de chaque segment vidéo déjà présent. Cela réduit les risques de répétition et de coupure sur les lecteurs qui vérifient ces adresses.
- **iPhone et iPad.** Si un film ou un épisode en ligne se fige pendant 30 secondes sans signaler d’erreur, l’application tente de reprendre la lecture à la dernière position. Si vous avez mis la lecture en pause, elle le reste.
- **Fire TV et Android TV.** L’application vérifie plus souvent la progression de la lecture pour éviter de recharger inutilement la chaîne quand la liste du direct défile.

**Vérifications de sécurité dans 1.0.34**

- **Des vérifications de sécurité plus claires pour les sauvegardes et les listes de lecture vidéo.** L'analyse de sécurité automatique de GitHub a signalé trois endroits du serveur. Aucun ne pouvait être exploité. Restaurer, télécharger ou supprimer une sauvegarde n'utilise qu'un fichier du dossier des sauvegardes, et la liste de lecture d'une vidéo est toujours envoyée comme liste de lecture, jamais comme page web. Les deux font maintenant cette vérification sous une forme que l'analyse reconnaît. Leur fonctionnement ne change pas.
- **L'explorateur de dossiers donne une erreur claire pour une demande inhabituelle.** Le troisième endroit est l'explorateur de dossiers pour choisir les dossiers d'une bibliothèque. Seuls les administrateurs peuvent l'ouvrir, et il affiche des noms de dossiers, jamais des fichiers ni leur contenu. Il doit pouvoir atteindre n'importe quel dossier du serveur, il reste donc tel quel. Une demande de deux dossiers à la fois donnait une erreur du serveur ; elle reçoit maintenant un message clair.

**La TV en direct qui partage un tuner occupé dans 1.0.33**

- **Une chaîne que quelqu'un regarde déjà démarre, au lieu d'une erreur.** Depuis 1.0.32, chaque qualité d'une chaîne utilise son propre tuner (ou sa propre connexion au fournisseur). Quand il n'en restait aucun de libre, une TV à la maison pouvait indiquer que tous les tuners étaient occupés, pour une chaîne qu'un téléphone hors de chez vous regardait déjà en qualité inférieure. Un iPhone hors de chez vous pouvait indiquer que le serveur était occupé, alors que la chaîne était déjà convertie pour quelqu'un d'autre. Désormais, Vibe essaie d'abord toutes les sources qui ont la chaîne. Quand aucune n'a plus de tuner, de connexion ou de convertisseur libre, il rejoint le flux de la chaîne déjà en cours dans la qualité la plus proche, qui peut être inférieure ou supérieure. Quand seuls les convertisseurs sont occupés et que rien n'est en cours à rejoindre, un lecteur qui peut lire la chaîne telle qu'elle est diffusée la reçoit en pleine qualité. Quand le serveur est aussi occupé, la **limite de débit à distance** ou le débit maximal d'une personne peuvent être dépassés, pour que la chaîne démarre.
- **Baisser la qualité ne finit plus par une erreur.** Quand l'app baissait la qualité d'une chaîne après des coupures et qu'aucun tuner n'était libre, l'image laissait place à une erreur. Maintenant, la chaîne continue.
- **Le replay garde votre position.** Baisser la qualité d'un programme en replay le relançait depuis le début. Le replay garde désormais la qualité avec laquelle il a démarré.
- **Plus de chaînes TV par internet s'adaptent à votre connexion.** Une chaîne du fournisseur que Vibe réempaquette pour l'app du téléphone ou de la TV est désormais elle aussi envoyée dans une qualité adaptée à votre connexion.
- **Une chaîne convertie se reconnecte après une coupure.** Quand l'app demande au serveur de convertir une chaîne qu'elle ne peut pas lire telle qu'elle est diffusée, une coupure pouvait finir par une erreur. Maintenant, elle se reconnecte, comme pour les autres chaînes.
- La reconnexion d'une chaîne convertie demande la nouvelle app du téléphone et de la TV. Les autres corrections ne demandent que le nouveau serveur.

**La TV en direct qui tient sur les données mobiles dans 1.0.32**

- **La TV en direct s'adapte à votre connexion.** Hors de chez vous, la TV en direct était toujours envoyée en Full HD (8 Mbit/s), quelle que soit la connexion, si bien qu'en données mobiles elle se figeait au bout d'une minute environ. Les apps du téléphone et de la TV mesurent désormais la connexion au lancement d'une chaîne, et Vibe l'envoie en 1080p, 720p, 480p ou 360p selon ce qui passe, comme pour les films. À la maison en Wi-Fi rapide, rien ne change. Si la chaîne s'arrête encore quelques fois, l'app la relance en qualité inférieure. La **limite de débit à distance** (Paramètres du serveur) et le débit maximal de chaque personne s'appliquent maintenant aussi à la TV en direct.
- La mesure de la connexion demande la nouvelle app du téléphone et de la TV. Les limites s'appliquent avec le nouveau serveur seul.

**Des enregistrements qui utilisent votre deuxième tuner dans 1.0.31**

- **Les enregistrements utilisent chaque source qui a la chaîne.** Quand deux HDHomeRun ont la même chaîne, ou un HDHomeRun et un fournisseur de TV par internet, un enregistrement n’est marqué en conflit que lorsqu’ils sont tous occupés. Il enregistre depuis celui qui a un tuner libre. Avant, avec deux HDHomeRun de 2 tuners chacun, un troisième enregistrement en même temps n’était pas fait, alors que le second appareil était libre. Un enregistrement qui attend de reprendre garde son tuner. Un enregistrement de priorité plus basse ne prend jamais le tuner dont un enregistrement de priorité plus haute a besoin. Cela s’applique quand **Sources TV en direct avec les mêmes chaînes** (Paramètres du serveur) est sur **Secours**, la valeur par défaut. Avec **Séparées**, chaque enregistrement utilise sa propre source, comme avant.
- **Les grandes listes de chaînes sont plus rapides.** Avec deux sources de plusieurs dizaines de milliers de chaînes, la liste des chaînes et le passage à un tuner de secours sont beaucoup plus rapides.
- **Votre DJ ne remplit plus la mémoire du serveur.** Chaque complément d’un set laissait en mémoire une nouvelle requête de base de données, tant que le serveur tournait. Désormais, une seule requête est réutilisée.
- **Les services d’informations musicales savent qui demande.** Vibe donne désormais la page de son projet quand il demande des informations à MusicBrainz, TheAudioDB, au service météo et à Schedules Direct, comme MusicBrainz le demande à toutes les applis. Il ne nomme jamais votre serveur ni vous.

**Liens de serveur plus sûrs, des sets DJ qui continuent et le Galaxy Fold dans 1.0.30**

- **Un lien ne peut plus envoyer votre connexion à un autre serveur.** L’appli lit désormais l’adresse d’un serveur de la même façon que le code réseau du téléphone. Une adresse avec une barre oblique inversée, un nom d’utilisateur ou des espaces est refusée : un lien d’invitation piégé ne peut donc pas garder votre connexion enregistrée pendant que l’appli communique avec un serveur qui imite le vôtre, ni joindre une adresse internet en simple http comme si elle se trouvait sur votre réseau domestique.
- **Les codes d’association des TV ne peuvent pas être devinés.** Après 10 mauvais codes d’association depuis un même compte en 10 minutes, ou 30 depuis une même adresse, Vibe n’en accepte plus de sa part jusqu’à la fin de ces 10 minutes. Personne ne peut connecter une TV en attente à son propre compte en essayant des codes.
- **Les recherches récentes sont propres à chaque personne.** Chaque serveur, compte et profil du téléphone ou de la TV a sa propre liste : un profil enfant ne voit plus les recherches d’un parent. Se déconnecter d’un serveur efface ses listes.
- **Les sets DJ continuent sur leur lancée.** Un set continu ne s’arrête plus après six morceaux quand le DJ a dû élargir l’ambiance, et un morceau n’est plus ajouté deux fois à la file d’attente au démarrage. La cabine indique maintenant quand le DJ a élargi l’ambiance ou le tempo. Un démarrage qui échoue garde le set et les filtres que vous avez choisis, et indique pourquoi en haut de l’écran. Les boutons Tous de l’époque et de l’ambiance affichent le bon libellé, un set démarre de la même façon depuis sa carte et depuis son bouton de lecture, et les cartes des sets tiennent à l’écran sur Apple TV et Android TV. Lancer un film ou un flux met désormais en pause un mix DJ, et pas seulement le lecteur de musique.
- **Radio vous dit de nouveau dans votre langue qu’il n’y a pas assez de musique** quand rien dans votre bibliothèque ne correspond, au lieu du message en anglais du serveur.
- **Les paramètres d’administration de l’appli demandent avant d’abandonner des modifications.** Quitter une page de paramètres, un utilisateur, un profil ou une modification groupée sans avoir enregistré vos changements, par un onglet, Retour ou un balayage, demande d’abord confirmation.
- **Les messages sur iPhone** apparaissent au-dessus du clavier et des boutons Enregistrer, et VoiceOver les lit une seule fois sans vous faire perdre votre position.
- **Galaxy Z Fold 3, 4 et 5 :** le lecteur et les panneaux savent désormais dans quel sens va le pli, si bien que le mode Flex place l’image au-dessus du pli et que la position livre garde les menus d’un seul côté. Les menus d’options (audio, sous-titres, qualité, tri) évitent eux aussi la pliure. Les Galaxy Z Flip et Razr reçoivent de nouveau des films convertis pour leur propre écran, et non en 4K.
- **Des écrans plus fluides.** L’espace de la barre d’onglets reste en place quand un lecteur ouvert par-dessus une série se ferme, et le dernier épisode n’est donc pas caché. La barre de navigation latérale reste affichée pendant que vous tapez sur un iPad. Dans Paramètres, Retour vous ramène à l’écran d’où vous les avez ouverts. La barre A–Z d’une bibliothèque n’apparaît et ne disparaît plus avec le mini-lecteur, et les tuiles des bibliothèques d’une même rangée s’alignent. Movie Match termine une série de cartes dont un film a été supprimé au lieu de charger indéfiniment. Dans l’administration, l’écran Activité n’affiche plus deux fois la même ligne, et enregistrer un utilisateur que quelqu’un d’autre a supprimé ne le recrée plus. Sur une TV, un générique ou l’écran d’ambiance ne démarre plus par-dessus un mix DJ.
- Les changements demandent la nouvelle appli téléphone et TV (le changement pour le Galaxy Fold demande la nouvelle appli Android). Le serveur reçoit la limite des codes d’association et la correction de Movie Match.

**Une TV en direct qui dit pourquoi, des téléphones qui la décodent eux-mêmes et des erreurs qu’on peut toujours fermer dans 1.0.29**

- **La TV en direct dit pourquoi une chaîne ne démarre pas.** Quand tous les tuners d’un HDHomeRun sont utilisés, ou qu’une chaîne n’a pas de signal, le lecteur le dit. Vibe ne prend plus le refus du tuner pour un problème de carte graphique : avant, il essayait la carte graphique, puis le processeur, puis le logiciel, encore et encore. Quand tous les tuners sont occupés, Vibe libère ceux qu’il gardait prêts pour personne et réessaie une fois. Une chaîne sans signal sur un HDHomeRun est essayée sur le suivant. Vibe lit désormais le nombre de tuners d’un HDHomeRun.
- **Les téléphones et Fire TV lisent la TV en direct eux-mêmes.** Les applis indiquent au serveur quelle vidéo elles savent décoder : le serveur envoie l’image du tuner telle quelle et ne convertit que ce que l’appareil ne peut pas lire. **Décoder la TV en direct sur cet appareil** (Réglages → Lecture → Cet appareil) est activé sur les téléphones Android et Fire TV, et désactivé sur iPhone, iPad et Apple TV. Désactivez-le si les chaînes ne démarrent pas, saccadent ou présentent des lignes. Dans le navigateur d’un téléviseur, le même interrupteur se trouve en mode TV. Il est désactivé au départ sur les téléviseurs Samsung, LG et Hisense, dont les navigateurs ne savent souvent pas afficher l’image d’un tuner telle qu’elle arrive, et activé dans les navigateurs Fire TV et Android TV. Les vignettes de la Multivue ne sont converties que si le navigateur ne peut pas lire leur vidéo. Les navigateurs d’ordinateur reçoivent désormais les chaînes MPEG-2 d’un HDHomeRun converties d’emblée, au lieu du son avec une image noire.
- **Une erreur dans l’appli peut toujours être fermée.** L’écran d’erreur a Fermer et une flèche de retour, lisibles aussi dans les thèmes clairs, et le bouton Retour d’Android le ferme. Réessayer repart de zéro. Le lecteur, la TV en direct, le multiview, les photos et Wrapped ont leur propre écran d’erreur avec un moyen de revenir : vous n’avez plus à fermer l’appli.
- **Le DJ sur téléphone et clé TV sonne comme le style choisi.** Doux garde de longs enchaînements tout en douceur. Automatique enchaîne sur environ 8 mesures, avec des bascules rapides. Énergique utilise des enchaînements courts, et une coupure rapide sur le temps quand deux morceaux ne peuvent pas être calés. Minimal utilise des fondus courts et simples. Les bascules se font en un temps, ou sur une mesure en Doux. L’écran DJ démarre avec votre Style de transition (un set choisit le sien), et Réglages → Lecture l’affiche même avec Automix désactivé. La longueur des enchaînements suit aussi le style sur le web.
- **Your DJ ne bloque plus le serveur.** Sur les grandes bibliothèques musicales, démarrer ou compléter un set pouvait figer tout le serveur 3 à 6 secondes, le temps de reconstruire son index musical. L’index est désormais reconstruit en arrière-plan, les petits sets sont cherchés directement, et la modification d’un album ou d’un artiste ne recharge que ses morceaux.
- **Moins d’avertissements des services musicaux.** Quand MusicBrainz ou TheAudioDB disent être occupés, Vibe cesse de les interroger un moment et le note une seule fois dans le journal, et non une fois par artiste. Ces titres sont redemandés au passage suivant au lieu de compter comme des échecs. Le résumé de Reconnaître la musique indique si l’identification est activée et quels services n’ont pas répondu. Les lignes du journal du serveur sont colorées selon leur niveau : une ligne d’information qui parle d’erreurs n’est plus en rouge.
- **Moins de conversions pour les films sur les téléviseurs.** L’écran 1280 × 720 du navigateur d’un téléviseur ne l’empêche plus de lire des films 1080p : Vibe les réempaquette au lieu de les convertir. La ligne de démarrage du film dans le journal nomme l’appareil.
- Le décodage de la TV en direct, les écrans d’erreur et les styles DJ demandent les nouvelles applis téléphone et TV. Le reste est dans le serveur et l’appli web.

**Une barre d’onglets sur chaque écran, des sets DJ et l’iPhone Duo dans 1.0.28**

- **La barre d’onglets reste sur chaque écran de l’appli téléphone.** Elle disparaissait sur les pages ouvertes depuis un onglet, comme le mode DJ, Radio, Demandes ou un album, et le mini-lecteur restait suspendu au-dessus du vide laissé par la barre. Désormais la barre reste, le mini-lecteur se place juste au-dessus, et toucher un onglet vous ramène à cet onglet au lieu d’en ouvrir une deuxième copie. Sur les tablettes, la barre de navigation latérale reste elle aussi.
- **Le mode DJ propose des sets tout prêts :** Échauffement, Peak time, Soirée à la maison, Soirée rétro, Entraînement, Road trip, Dimanche matin, Dîner entre amis, Concentration, Heure dorée, After et Vos favoris, ainsi qu’une Fête de Noël du 1er décembre au 6 janvier et un Réveillon du Nouvel An. Un set remplit les réglages, et vous pouvez tout modifier avant de lancer. Les sets construits sur un seul style de musique n’apparaissent que si votre bibliothèque en contient.
- **Choisissez la musique par style, époque et ambiance.** Les styles de musique comme « Électronique », « Hip-hop et R&B » ou « Soul, funk et disco » regroupent les genres propres à votre bibliothèque, si bien qu’un seul appui choisit à la fois Deep House, Techno et Drum & Bass. Les époques vont des années 60 aux trois dernières années, avec en plus « Des années 80 aux années 2000 » et « Classiques (avant 1980) ». Les boutons de tempo restreignent maintenant vraiment la musique, et les tempos lent et rapide demandent aussi des morceaux calmes ou animés. Quand rien dans votre bibliothèque ne correspond à une ambiance ou à un tempo, le DJ l’élargit et vous le dit au lieu de s’arrêter sur une erreur.
- **La cabine du DJ** affiche ses libellés et ses nombres dans votre langue, demande confirmation avant que le bouton Arrêter n’efface un mix que vous n’avez pas enregistré (ou l’enregistre pour vous), et utilise deux colonnes sur les tablettes.
- **Prête pour l’iPhone Duo et les autres téléphones pliables.** L’appli occupe tout l’écran intérieur. Le lecteur se partage de part et d’autre du pli quand le téléphone est à moitié ouvert, les panneaux évitent la pliure, et les grilles choisissent leur nombre de colonnes selon la largeur. Plier ou déplier conserve votre position dans les grilles, le carrousel de l’accueil, les photos, la file d’attente et les paroles. Les pages d’album, de playlist et de podcast placent la pochette à côté du titre sur les écrans peu hauts et larges. Un film lancé téléphone plié n’est plus limité à la qualité du petit écran une fois que vous dépliez.
- **En cours de lecture** défile et fait avancer les paroles plus en douceur, le cœur à côté de chaque morceau de la liste À suivre fonctionne avec VoiceOver et TalkBack, le bouton Arrêter demande confirmation avant de vider une longue file d’attente, et faire glisser la barre de lecture n’entre plus en conflit avec le défilement de la page. Radio dit pourquoi elle n’a pas pu démarrer au lieu de toujours mettre en cause votre bibliothèque.
- **Plus simple à utiliser partout.** Une revue complète de l’appli a corrigé une centaine de problèmes. Les tuiles des bibliothèques sont lisibles dans les thèmes clairs. Les lecteurs d’écran annoncent la progression et l’état de visionnage sur les affiches, ce qui passe sur chaque chaîne et chaque chiffre du code PIN. Annuler un téléchargement à moitié fini, dissocier une TV, supprimer un signet et réinitialiser l’ordre des chaînes demandent d’abord confirmation. Les heures suivent votre réglage 12 ou 24 heures, et les notes votre langue. Le clavier ne cache plus les champs de commentaire, de réponse et de réglages. Le bouton Retour d’Android fonctionne dans Paramètres et Découvrir. Movie Match garde ses boutons à l’écran, et un vote qui échoue ne fait plus perdre la carte. Sur iPhone, les messages comme « Ajouté à la file d’attente » apparaissent brièvement au-dessus de la barre d’onglets au lieu d’une alerte qu’il faut fermer.
- **Android :** les vidéos se mettent en pause quand le casque est débranché et s’effacent devant les appels et le son des autres applis.
- Les changements demandent la nouvelle appli téléphone et TV ; le serveur ne change pas, à part les traductions.

**Première configuration et mots de passe enregistrés plus sûrs dans 1.0.27**

- **Configurer un nouveau serveur demande un code de configuration, sauf si vous l’ouvrez depuis votre réseau domestique.** Ouverte avec l’adresse du serveur sur votre réseau domestique, la configuration fonctionne comme avant. Ouverte autrement (votre domaine, ou depuis internet), l’étape du compte administrateur demande un code de configuration à usage unique. L’installateur l’affiche à la fin, et Vibe l’écrit dans son journal et dans `setup-code.txt` dans son dossier de données. Cinq codes faux bloquent cette adresse pendant 15 minutes. Personne n’arrivant le premier sur un nouveau serveur ne peut se l’approprier, pas même avec une page web qui fait pointer son propre nom vers votre serveur.
- **Une session volée ne peut plus ajouter de mot de passe, de PIN ni de validation en deux étapes à un compte qui n’en a pas.** Les comptes en authentification unique (single sign-on) et les profils de la maison sans mot de passe doivent s’être connectés sur cet appareil dans les 10 dernières minutes pour en ajouter un (par single sign-on, pour un compte single sign-on). Sinon Vibe vous demande de vous déconnecter et de vous reconnecter.
- **Les clés et mots de passe enregistrés restent liés à l’adresse pour laquelle ils ont été enregistrés.** Quand vous changez l’adresse de Radarr, Sonarr, Bazarr, d’un service d’IA, d’un service de notifications, de Home Assistant, du single sign-on, d’une source Live TV, du tableau de bord de sécurité ou d’un import Emby, Jellyfin ou Plex, Vibe redemande la clé ou le mot de passe au lieu d’envoyer celui enregistré à la nouvelle adresse. Un nouveau chemin sur le même serveur le conserve.
- **Installateur : les visiteurs en IPv6 peuvent être bannis.** Avec Caddy, Nginx ou sans proxy, l’installateur donne l’IPv6 au réseau de Vibe quand le serveur l’a et que Docker est en version 27 ou plus. Vibe voit alors l’adresse IPv6 propre à chaque visiteur, et fail2ban et CrowdSec peuvent en bannir un ; avant, ils arrivaient tous de la même adresse Docker et ne pouvaient pas l’être. L’activer redémarre les conteneurs une fois. `--no-ipv6` garde seulement l’IPv4, et l’installateur revient de lui-même à l’IPv4 si Docker ne peut pas créer le réseau.
- Les changements sont dans le serveur et l’installateur ; les applis téléphone et TV ne changent pas. Sur un serveur déjà installé, le premier `install.sh --upgrade` (ou la première mise à jour automatique hebdomadaire) met à jour l’installateur et le suivant active l’IPv6.

**Connexions plus sûres, une bibliothèque qui garde son historique et des listes Subsonic complètes dans 1.0.26**

- **Votre historique reste quand les fichiers bougent.** Déplacer ou renommer de la musique (avec Picard, beets ou à la main), des livres audio ou des épisodes garde les lectures, les j’aime, les playlists et les corrections de paroles. Un dossier lié dont le partage répond par une erreur, ou une analyse de quelques dossiers seulement, ne supprime plus de titres et ne coupe plus une série en deux.
- **Noms de fichiers mieux lus :** les épisodes d’anime nommés « Série - 01 » reçoivent leur numéro d’épisode, et un nom comme « Blade.Runner.2049.2017 » trouve le film de 2017. Deux bibliothèques ne peuvent plus recevoir des dossiers qui se chevauchent, ce qui faisait passer des fichiers de l’une à l’autre lors des analyses.
- **Connexions plus sûres.** Activer la validation en deux étapes demande votre mot de passe actuel, pour qu’une personne ayant volé une session ne puisse pas vous bloquer. Modifier **Admin → Réseau** demande un administrateur connecté sur un appareil, pas une clé d’API. Un profil perd les droits de demande que son titulaire a perdus. Les connexions par authentification unique (SSO) en attente ne peuvent plus remplir la mémoire du serveur.
- **« Transcodages simultanés max. » compte tout :** films, téléchargements convertis, DLNA et Play To, et conversions de TV en direct. Avant, le serveur pouvait lancer plusieurs fois plus de conversions que le réglage ne le permettait.
- **Enregistrements :** enregistrer de nouveau une émission après l’avoir annulée n’écrase plus l’enregistrement conservé, et un enregistrement qui ne démarre pas n’arrête plus les autres prévus au même moment.
- **Les applis Subsonic voient toute votre bibliothèque :** les listes d’artistes, de dossiers, de favoris et de playlists ne s’arrêtent plus à 500. La navigation par année, Écoutés récemment, Les plus écoutés et la recherche fonctionnent désormais. Les écoutes depuis les applis Subsonic comptent dans les Statistiques, Fait pour vous et Your DJ, et leurs conversions sont limitées pour qu’une appli ne puisse pas occuper le serveur.
- **Les scrobbles Last.fm ne se perdent plus** quand Last.fm ne répond pas : ils sont gardés et envoyés plus tard. Le temps en pause ne compte plus comme écoute, et le nombre de lectures dépasse enfin 1.
- **Les sauvegardes ne figent plus le serveur** pendant leur création, et une sauvegarde qui échoue en cours de route ne bloque plus les suivantes.
- **Appli téléphone :** verrouiller l’iPhone pendant une diffusion Cast ne ramène plus la lecture sur le téléphone. **Associer une TV** montre l’appareil et d’où il demande avant que vous approuviez. Retirer un serveur enregistré demande d’abord, indique ce qui sera supprimé et déconnecte le téléphone de ce serveur. Un téléchargement converti qui échoue en cours de route n’est plus enregistré comme un film complet.
- **Web :** **Admin → Réseau** ne plante plus quand l’adresse publique n’a pas de https://, les profils enfants créés dans **Admin → Utilisateurs** utilisent vos réglages enfants par défaut, et la Qualité automatique ne laisse plus le lecteur affiché en pause après un changement de qualité.
- **Installateur :** la mise à jour automatique hebdomadaire (et `install.sh --upgrade`) fonctionne de nouveau ; elle s’arrêtait sur une erreur à chaque exécution.
- La mise à jour du serveur apporte les corrections de bibliothèque, de connexion, de transcodage, d’enregistrement et de musique. Les changements côté téléphone demandent la nouvelle appli, et les applis téléphone antérieures à 1.0.26 ne peuvent pas activer la validation en deux étapes (le web le peut).

**Détection fiable des bibliothèques et lecture plus fluide sur iPhone dans 1.0.25**

- **Les films ne disparaissent plus quand un partage réseau tarde à se réveiller.** Un partage qui mettait du temps à répondre pendant une analyse pouvait perdre ses films, ses séries et l’historique de visionnage de tout le monde ; ils revenaient plus tard comme nouveaux, sans historique. Désormais rien n’est retiré d’un dossier qui n’a pas répondu, a cessé de répondre ou n’a pas pu être lu.
- **Les nouveaux fichiers des partages réseau ne sont plus manqués.** La détection automatique marquait un dossier comme vérifié avant que l’analyse l’ait lu, si bien qu’un partage qui décrochait ou un redémarrage en cours de route perdait le changement jusqu’à la prochaine analyse complète. Un dossier reste maintenant à vérifier jusqu’à ce qu’une analyse confirme l’avoir lu, et un fichier encore en cours de copie quand il a été trouvé est relu une fois la copie terminée.
- **Un partage lent ne retarde plus les autres**, et attendre un partage qui ne répond pas n’occupe plus un cœur du processeur.
- **Analyser toutes les bibliothèques vous dit quand un partage était hors ligne.** **Admin → Tâches** affiche une erreur nommant la bibliothèque et les dossiers illisibles, et réessaie au bout de 30 minutes (puis 1, 2 et 4 heures) au lieu du lendemain. Une analyse ne reste plus bloquée quand un partage cesse de répondre en cours de route, et n’attend plus des heures derrière les vignettes ou l’analyse musicale.
- **Mode respectueux des disques :** une bibliothèque répartie sur plusieurs disques est analysée un disque à la fois, et un disque ne compte comme fait qu’une fois réellement lu.
- **Davantage est trouvé automatiquement :** les fichiers des dossiers liés (liens symboliques), un dossier de bibliothèque qui est un lien vers un partage réseau, deux bibliothèques sur le même dossier, un disque monté sur un dossier de bibliothèque après le démarrage du serveur (Linux) et les séries contenant un dossier que le serveur ne peut pas ouvrir. Un dossier écrit sans arrêt, comme un enregistrement ou un téléchargement, ne retarde plus les autres nouveaux fichiers de plus de 5 minutes, et les disques montés à la demande peuvent rester en veille quand ils ne servent pas.
- **Les dossiers système, de corbeille et d’instantanés sont ignorés :** lost+found, System Volume Information, les corbeilles des NAS (@Recycle, #recycle) et #snapshot. Les fichiers ajoutés depuis ces dossiers quittent la bibliothèque.
- **La TV en direct ne se fige plus sur iPhone, iPad et Apple TV** quelques secondes après avoir choisi une chaîne ou après la reconnexion d’une chaîne. Le serveur tient maintenant lui-même stable la liste de lecture de chaque chaîne, avec des morceaux d’une seule durée, et une chaîne démarre avec deux morceaux prêts. Les chaînes en définition standard ne sont plus agrandies en 1080p par le processeur, les anciens morceaux ne s’accumulent plus sur le disque après une reconnexion, et une qualité quittée par le lecteur cesse d’être convertie en quelques secondes.
- **La qualité automatique de l’app mobile suit votre connexion.** Elle retient votre débit séparément pour le Wi-Fi et les données mobiles : un film lancé en 4G après avoir quitté la maison ne démarre plus à la qualité du Wi-Fi. Si un film s’arrête sans cesse pour charger, l’app mesure de nouveau et passe à une qualité plus basse là où vous en étiez. Téléphones et tablettes reçoivent des conversions à la taille de leur écran (1440p au lieu de 4K sur un iPhone), ce qui économise des données et du travail pour le serveur. Une chaîne en direct qui ne démarre pas est réessayée une fois convertie, comme dans le navigateur.
- **Le chargement n’est plus signalé comme une pause**, il ne déclenche donc plus les webhooks de pause, les automatisations Home Assistant ni Trakt. Les admins voient dans les détails d’une session quand le lecteur de quelqu’un s’arrêtait sans cesse pour charger (« Player stalled 3 times (20 s in all) »), et le journal du serveur le note à la fin de la session.
- **Corrigé :** désactiver les sous-titres ou changer de piste ne fige plus brièvement l’app iPhone pendant le chargement d’une vidéo.
- La mise à jour du serveur apporte les corrections des bibliothèques, des analyses et de la TV en direct. Les changements de qualité automatique, de chargement et de taille selon l’écran demandent la nouvelle app mobile.

**Votre DJ, un menu sur chaque titre et de la musique sans réseau dans 1.0.24**

- **Votre DJ ne fige plus le serveur.** Sur une grande bibliothèque musicale, chaque fois que Votre DJ cherchait d’autres titres, le serveur s’arrêtait 4 à 5 secondes et mettait en pause les films et la musique de tout le monde. Cela prend maintenant bien moins d’une demi-seconde.
- **L’app TV vous garde connecté.** Sur les téléviseurs LG et Samsung, changer de profil ou un redémarrage du serveur après une mise à jour pouvait vous renvoyer à l’écran de connexion. Désormais, un serveur en train de redémarrer affiche **Réessayer** et vous restez connecté. Les boutons de filtre comme Genre et Année affichent un seul contour net à la sélection au lieu de deux, et la barre du haut reste opaque quand vous faites défiler.
- **La TV en direct continue malgré les coupures.** Sur les téléviseurs et dans le navigateur, une chaîne pouvait jouer quelques secondes, s’arrêter pour charger, puis reprendre. Après une coupure, le lecteur attend désormais d’avoir quelques secondes d’avance, si bien que les suivantes passent inaperçues. Le journal du serveur indique maintenant chaque chaîne lancée, comment elle arrive au lecteur, et avertit quand une chaîne ne peut pas être convertie aussi vite qu’elle est lue.
- **Un menu sur chaque titre dans l’app du téléphone :** lire ensuite, ajouter à la file d’attente, ajouter à une playlist, lancer la radio, aller à l’album ou à l’artiste, télécharger et signaler comme abîmé.
- **La musique continue quand le réseau faiblit.** Pendant l’écoute, le téléphone enregistre à l’avance les titres suivants (5 par défaut, de 0 à 20 dans **Paramètres → Chansons gardées prêtes**), en Wi-Fi ou en données mobiles.
- **Les albums et playlists téléchargés se lisent sans connexion.** Après **Tout télécharger** sur un album ou une playlist, il apparaît dans **Téléchargements → Albums et playlists** et se lit en entier hors ligne.
- **Télécharger via Wi-Fi uniquement, ou Wi-Fi et données mobiles** : un choix clair dans les Paramètres. Wi-Fi uniquement reste le réglage par défaut.
- **Les mixes DJ sur téléphone restent dans le rythme.** Les enchaînements commencent pile sur le temps, et un enchaînement impossible à garder en rythme devient un court fondu au lieu de deux titres décalés.
- **Plus de choses dans CarPlay et Android Auto.** L’écran En cours de lecture gagne **Mélanger**, **Lancer la radio** et **Signaler comme abîmé**. L’onglet Musique ajoute Albums, Titres, Radio d’un titre et Téléchargements, qui se lisent sans connexion.
- **Les titres lus depuis le téléphone comptent.** Les titres téléchargés et ceux gardés prêts s’ajoutent maintenant à votre historique, aux statistiques (« Depuis un fichier sur le téléphone »), à Last.fm, à ListenBrainz et à Votre DJ.
- **Des connexions plus sûres.** Le jeton d’un lien média ne sert plus qu’à lire des médias, quelle que soit la façon dont il est envoyé : il ne peut ni lire ni modifier un compte. La télécommande et les mises à jour en direct n’acceptent plus qu’un ticket à usage unique (les apps depuis la 1.0.11 l’utilisent déjà). L’app du téléphone vous demande de vous reconnecter quand un serveur enregistré apparaît à une autre adresse ; l’app Roku n’envoie plus votre connexion à un serveur qu’elle ne fait que vérifier ; et la page d’accueil Samsung, LG et Hisense ne joint un serveur sur Internet qu’en https://, sauf si vous tapez http://.
- **Corrigé :** dans le navigateur, une vidéo qui n’avait pas pu se charger une fois échouait jusqu’au rechargement de la page.
- La mise à jour du serveur apporte les corrections de Votre DJ, de l’app TV, de la TV en direct et de sécurité du serveur. Les changements du téléphone, de Roku et de la page d’accueil Samsung, LG et Hisense demandent la nouvelle version de ces apps.

**TV en direct sur iPhone, iPad et Apple TV dans 1.0.23**

- **Les chaînes TV d'un HDHomeRun ou d'un autre tuner TV se lisent sur iPhone, iPad et Apple TV.** Elles restaient en chargement parce que le lecteur d'Apple ne peut pas afficher le format vidéo envoyé par les tuners. Le serveur le convertit désormais pour ces apps, donc aucune mise à jour de l'app n'est nécessaire. Chaque chaîne regardée sur un appareil Apple n'est convertie qu'une fois, quel que soit le nombre de spectateurs. La radio et les chaînes TV par internet ne changent pas.

**Choix de sécurité et vérification complète dans 1.0.21**

- **Quitter un profil enfant demande un adulte.** Un profil enfant qui passe à un profil sans code PIN demande désormais le mot de passe du titulaire du compte. Si le titulaire se connecte uniquement par authentification unique, donnez plutôt un code PIN à ce profil.
- **Les enregistrements sont pour ceux qui utilisent le magnétoscope.** Seuls les administrateurs et les personnes autorisées à utiliser le magnétoscope voient la TV enregistrée. Les profils enfants de ces comptes voient les enregistrements dans la limite de leur classification.
- **Personne d'autre ne peut bloquer votre compte.** Les mauvais mots de passe ne bloquent plus un compte que pour le réseau d'où ils viennent, donc quelqu'un d'autre ne peut plus vous empêcher de vous connecter. Les vérifications de votre mot de passe actuel ou de votre code de validation en deux étapes s'arrêtent après 5 essais ratés.
- **Les liens n'ouvrent que les médias.** Un jeton de connexion dans une adresse web n'ouvre plus que les vidéos, la musique, les images et les téléchargements. Les autres sites web ne peuvent plus utiliser votre compte depuis le navigateur, sauf ceux qu'un administrateur ajoute dans **Administration → Réseau → Autres sites web**. Les scripts qui mettent un jeton dans l'adresse pour appeler l'API doivent l'envoyer dans l'en-tête Authorization.
- **Corrigé :** annuler un enregistrement entre deux parties supprimait ce qui était déjà enregistré ; les réglages Maison connectée perdaient votre saisie toutes les quelques secondes ; toucher une étoile de note sur téléphone ouvrait un membre de la distribution ; le bouton Aller de l'explorateur de dossiers enregistrait le formulaire de bibliothèque derrière lui.
- **Lecteurs :** le menu de la minuterie, Échap, l'ordre aléatoire, vider la file, Regarder à nouveau et marquer comme lu le dernier morceau ou la dernière partie d'un livre audio fonctionnent comme prévu.
- **Administration :** les tâches et les analyses de bibliothèque ne restent plus sur « En cours… », Modifier les autorisations en lot ne change que ce que vous avez changé, les clés masquées ne sont plus abîmées quand vous tapez à côté, et les erreurs d'authentification unique s'affichent comme des messages.
- **Un serveur plus léger :** moins de code, et Administration → Utilisateurs se charge avec 3 requêtes à la base de données au lieu d'une par utilisateur.

**Des sets DJ plus fluides, des notifications au choix et des pochettes de listes dans 1.0.20**

- **Les sets DJ gardent le tempo.** Lire en mix et Votre DJ choisissent le morceau suivant proche du tempo actuel (la moitié et le double comptent comme proches) : le set ne saute plus du lent au rapide.
- **Les mix arrivent au bon moment.** Une transition commence dans le dernier quart du morceau qui se termine et arrive dans le premier quart du suivant, sur une phrase ou une ligne de 8 mesures : en sortant d’un breakdown ou d’un outro plutôt qu’en plein drop, vers l’intro ou le drop du suivant.
- **Choisissez vos notifications** dans **Réglages → Notifications** (web et appli) : nouveaux épisodes des séries que vous suivez, nouveaux films, nouvelles séries, nouvelle musique, nouveaux livres audio, demandes et problèmes signalés. La musique et les livres audio sont désactivés tant que vous ne les activez pas. Seuls les titres que vous pouvez regarder ou écouter vous sont signalés.
- **Les listes ont une pochette.** Les listes sans image, y compris celles importées, reçoivent une pochette faite de leurs premiers albums, de leur nom et d’une couleur à elles. Une pochette que vous avez choisie n’est jamais remplacée.
- **Un bouton Retour sur grand écran** dans la barre du haut de l’application web.
- **La détection du tempo fonctionne dans la version autonome.** Le modèle « Beat This! » fonctionne maintenant aussi dans les téléchargements autonomes pour Windows, macOS et Linux, pas seulement avec Docker et Node. Les applis téléphone et TV en profitent aussi : leurs mix utilisent l’analyse des temps et des phrases du serveur.
- **OpenRouter (modèles gratuits) fonctionne à nouveau.** Le préréglage utilise maintenant le routeur de modèles gratuits d’OpenRouter ; les fournisseurs encore sur le modèle gratuit Llama 3.3 retiré y passent tout seuls.

**Des importations plus propres dans 1.0.19**

- **Importer depuis Emby, Jellyfin ou Plex n’ajoute plus de listes ni de collections vides** : elles ne sont créées que si une partie de leur contenu se trouve dans vos bibliothèques. Celles qu’une importation précédente a créées vides peuvent être supprimées depuis la page Listes de lecture.

**Radio, DJ façon club et signalement des morceaux abîmés dans 1.0.18**

- **La radio dans l'application mobile.** Lancez une radio à partir d'un morceau, d'un album, d'un artiste ou de toute une bibliothèque musicale, ou choisissez un genre, une ambiance, un tempo et une décennie. **La lecture aléatoire** mélange la bibliothèque (ou un seul genre) avec des enchaînements simples, sans mix DJ.
- **Your DJ joue comme un set en club.** Une session démarre dans un type de musique (EDM et dance, hip-hop et rap, latino et reggaeton, manele, une décennie, musique de club ou pour la route…) et y reste. **Changer d'ambiance** passe à chaque fois à un autre set au lieu d'alterner entre les deux mêmes.
- **De meilleurs mix sur téléphone.** Les transitions ne sonnent plus toutes pareil : l'échange de basses, l'écho, le filtre et le fondu sonnent désormais différemment et varient d'un morceau à l'autre. **Précédent** revient au morceau précédent pendant un mix au lieu de relancer le morceau en cours. Les iPhone ne saccadent plus après un long mix (il faut pour cela la nouvelle version de l'application).
- **En cours de lecture défile sur téléphone.** Faites défiler vers le bas pour toute la liste À suivre, le visualiseur entier ou les paroles. À suivre commence toujours par le morceau en cours, y compris avec le DJ.
- **Signalez un morceau abîmé d'un seul geste** dans En cours de lecture, dans l'application et sur le web ; appuyez à nouveau pour annuler un signalement fait par erreur. Les administrateurs retrouvent la liste dans **Administration → Morceaux abîmés**, peuvent y ajouter les fichiers que le serveur n'a pas pu lire et supprimer du disque les morceaux choisis après confirmation. Seuls les fichiers dans les dossiers de la bibliothèque sont supprimés.

**Connexion Plex corrigée dans 1.0.17**

- **La connexion avec Plex fonctionne à nouveau** dans Importer des playlists et Importer mon historique. Le lien « Ouvrir la connexion Plex » se terminait par « We were unable to complete this request ». Il vous connecte désormais, et vous pouvez toujours saisir le code de 4 caractères sur plex.tv/link depuis n'importe quel appareil.

**Playlists par type, numéros du Top 10 dans l’application et musique récente pour les nouveaux auditeurs dans 1.0.16**

- **Les playlists sont séparées par type.** Playlists propose des onglets Musique, Podcasts, Livres audio et Autres médias, sur le web et dans les applications pour téléphone et TV. « Ajouter à une playlist » ne propose que des playlists du même type, et une nouvelle playlist prend le type du premier élément ajouté. Les playlists existantes sont classées selon la majorité de leurs éléments.
- **Le Top 10 affiche ses numéros dans les applications pour téléphone et TV**, les mêmes grands chiffres détourés que sur le web.
- **Les nouveaux auditeurs reçoivent de la musique récente.** Tant que vous n’avez pas aimé de morceaux ou écouté quelques titres, Fait pour vous et Votre DJ partent de la musique ajoutée le plus récemment au serveur et sortie le plus récemment, sans attendre d’historique d’écoute.

**Vos propres images pour plus de films dans 1.0.15**

- **Les dossiers de films avec un point dans leur nom** (« Guardians of the Galaxy Vol. 2 (2017) », « U.S. Marshals (1998) », « J. Edgar (2011) ») utilisent désormais l’affiche, le fond, le logo et le movie.nfo de ce dossier au lieu des images en ligne. L’historique de visionnage est conservé. Ils se mettent à jour à la prochaine analyse de la bibliothèque.

**Correctifs de sécurité de la version 1.0.14**

- **Images** : les adresses des images ne peuvent plus être déduites des noms de fichiers, donc les photos et autres images de vos dossiers ne peuvent plus être ouvertes en devinant. Les applications utilisent les nouvelles adresses d’elles-mêmes.
- **Sous-titres** : un fichier de sous-titres téléchargé ou placé à côté de la vidéo qui n’est pas vraiment un sous-titre est refusé au lieu d’être ouvert.
- **Connexion sur le réseau domestique** : les profils sans mot de passe ne sont proposés que sur la page du serveur lui-même, ouverte par son adresse IP, un nom du réseau domestique (comme nas.local) ou l’adresse publique définie dans les Réglages. Avec d’autres noms, le mot de passe est demandé. Un nouveau serveur ne peut être configuré que depuis sa propre page.
- **Limites** : un podcast conserve ses 5 000 épisodes les plus récents, et l’importation de votre historique depuis votre propre serveur Plex, Jellyfin ou Emby lit une quantité de données limitée.
- **Liens dans les bibliothèques** : sous Windows, les liens vers des dossiers de compte cachés, des partages administratifs (C$) et des chemins de périphérique sont bloqués ; sous macOS, les liens vers les dossiers système et ~/Library le sont aussi.
- **Code PIN** : définir ou changer un code PIN demande désormais votre mot de passe actuel, pour que personne ne puisse définir son propre code sur une session restée ouverte. Un lien de réinitialisation du mot de passe efface aussi le code PIN.
- **Fichiers du serveur** : sous Linux et Docker, la base de données et les sauvegardes ne sont lisibles que par le compte qui exécute Vibe.
- **Installateur Docker** : avec Caddy, nginx ou un tunnel Cloudflare, Vibe ne croit plus que les adresses client transmises par ce proxy, et non celles de n'importe quel conteneur du même réseau Docker. Lancez l'installateur avec --upgrade pour l'appliquer.

**Corrections d’images dans 1.0.12**

- **Les photos d’artistes se complètent toutes seules** : les artistes et albums sans image sont de nouveau recherchés, après un jour, puis de moins en moins souvent. Les bibliothèques récupérées avant l’arrivée des photos d’artistes de Deezer se mettent à jour dans les prochains jours.
- **Les albums crédités à plusieurs artistes** (« J Balvin; Bad Bunny ») affichent l’image du premier artiste de votre bibliothèque jusqu’à ce qu’une image propre soit trouvée.
- **Affiches sous Windows** : les images enregistrées à côté de vos médias s’affichent de nouveau quand la casse du dossier diffère du chemin de la bibliothèque.
- **Les nouveaux médias sont de nouveau trouvés avec la vérification automatique ou planifiée** : un redémarrage ne fait plus manquer au serveur ce qui a changé pendant qu’il était arrêté.

**Apportez vos playlists d’autres services dans la 1.0.10**

- **Importez des playlists** depuis Spotify, Tidal, YouTube / YouTube Music, Deezer ou Plex, ou depuis un fichier d’export (données de compte Spotify, Exportify, TuneMyMusic, Soundiiz, Google Takeout, CSV, M3U, XSPF). Allez dans **Playlists → Importer des playlists**. Vos **titres likés** peuvent venir aussi.
- **Chaque titre est rapproché d’un titre de votre bibliothèque.** Ceux que le serveur n’a pas sont ignorés et listés, et la liste peut être téléchargée. Ceux dont la correspondance n’est pas sûre (autre version, seuls certains artistes correspondent) sont ajoutés et affichés sous **À vérifier**.
- **Importer à nouveau complète la playlist** : seuls les titres nouveaux à la source sont ajoutés, et ceux que vous avez retirés ne reviennent pas.
- **Vos connexions ne sont jamais enregistrées** : MediaMax lit vos playlists et oublie la connexion en 30 minutes au plus.
- **Administrateurs** : les liens Deezer et YouTube, Plex et les fichiers fonctionnent tout de suite. La connexion avec Spotify, Tidal et Google demande une application développeur gratuite pour chacun ; **Admin → Paramètres du serveur → Import de playlists** vous guide pas à pas.

**Affiches, images et nouveaux médias dans la 1.0.9**

- **Incrustations sur les affiches** : notes et badges sur les affiches, pour chaque profil, dans **Paramètres → Affichage → Incrustations sur les affiches**, avec un aperçu. Activez les notes et les badges séparément.
  - **Notes** : jusqu’à quatre sources dans votre ordre (IMDb, Rotten Tomatoes, Metacritic, TMDB, Trakt, Letterboxd et d’autres), en haut ou en bas, en barre, en blocs ou en version minimale. Un titre sans note d’une source choisie peut afficher la suivante à la place.
  - **Badges** : NOUVEAU, résolution, HDR, Dolby Vision, Atmos, codec vidéo, format audio, canaux, classification et édition, dans l’ordre choisi, dans n’importe quel coin, en trois tailles.
- **Changer les images** : les **administrateurs** choisissent l’affiche, le fond, le logo ou la miniature d’un titre parmi tout ce que proposent TMDB et fanart.tv, via **Plus → Changer les images**. L’image choisie reste lors des actualisations des métadonnées.
- **Des images pour les titres qui n’en ont pas** : les titres sans métadonnées affichent une image générée dans leur propre couleur. Les **administrateurs** peuvent lancer **Générer les miniatures manquantes** pour créer des affiches à partir d’une image de la vidéo. Les vraies images les remplacent dès que les métadonnées sont trouvées.
- **Des pochettes pour tous les mix Pour vous**, Titres likés et Nouveautés.
- **Les métadonnées qui n’ont pas pu être chargées sont redemandées** : quand TMDB est indisponible ou saturé, les titres ne restent plus sans métadonnées pour de bon. La nouvelle tâche **Compléter les métadonnées manquantes** réessaie, de moins en moins souvent.
- **Les nouveaux médias sur les lecteurs réseau sont trouvés plus tôt** : lecteurs réseau, partages montés, dossiers WSL et Docker Desktop sont vérifiés régulièrement (toutes les 15 minutes, jusqu’à toutes les 5), là où la surveillance en direct ne voit pas les changements. **Sous Windows**, les partages réseau sont aussi surveillés en direct : les nouveaux médias apparaissent en une minute.

**Des morceaux reconnus à leur son dans la 1.0.8**

- **La radio et les mix associent les morceaux selon leur son** : chaque morceau est désormais mesuré de façon bien plus riche (timbre, rythme, harmonie, voix et dynamique), et la radio, Sans fin, Lire en mix, Votre DJ et Titres similaires s’en servent pour trouver des morceaux qui sonnent vraiment pareil.
- **Les morceaux sans genre reçoivent un style appris à partir de leur son**, pour tomber dans le bon type de musique. **Les genres définis par vous ou par vos tags ne changent jamais** : les genres affichés dans votre bibliothèque restent tels quels, et un style appris ne remplace jamais les genres propres d’un morceau, ceux de son album ou de son artiste, ni ses genres en ligne.
- **Les chansons de Noël sans tags ne sont reconnues à leur son qu’une fois que l’apprentissage s’est montré précis** sur vos morceaux étiquetés. Les **administrateurs** peuvent suivre l’apprentissage avec **Précision de l’apprentissage**, qui indique *pas encore* tant qu’il n’y a pas au moins 200 morceaux étiquetés dans au moins deux familles de genres, dont certains avec leurs propres genres ou des genres en ligne.
- **Tout se passe sur votre serveur** : rien n’est envoyé nulle part.
- **La première analyse après la mise à jour mesure vos morceaux existants en arrière-plan**, quelques milliers par exécution, donc une grande bibliothèque demande plusieurs exécutions. Les **administrateurs** peuvent la suivre dans **Administration → Paramètres du serveur → Métadonnées → Identification musicale**.

**Détection des temps par IA dans la 1.0.7**

- **Facultatif : le modèle d'IA Beat This!** trouve les temps et le premier temps de chaque mesure de façon plus fiable que l'analyse intégrée. Il aide surtout pour le hip-hop, la drum and bass et les morceaux aux charleys forts sur les contretemps. L'Automix et les mix DJ calent alors les mesures sur le bon temps.
- **Les administrateurs** l'activent dans **Administration → Paramètres du serveur → DJ IA → Détection des temps**. Il télécharge environ 83 Mo plus l'environnement d'IA natif et tourne en arrière-plan, environ 10 secondes par morceau avec 4 cœurs. Les mix ne l'attendent jamais.
- **Paramètres karaoké** : la carte du modèle ne s'affiche plus serrée dans une colonne étroite.

**Un Automix plus doux dans la 1.0.6**

- **Les échanges de basses sont plus doux** dans l'Automix du lecteur web et dans les mixes du DJ. Les deux lignes de basse se croisent sur une ou deux mesures au lieu de basculer d'un coup. La basse sortante reste aussi légèrement sous la nouvelle au lieu d'être coupée.
- **Le réglage Fondu enchaîné fonctionne désormais dans les applis mobile et TV** quand Automix est désactivé. Avant, elles l'ignoraient.
- **Les fondus s'adaptent aux morceaux.** Quand deux morceaux ne peuvent pas être calés sur le tempo, Automix fait un fondu d'environ 6 secondes s'ils se ressemblent. S'ils diffèrent par la tonalité, l'énergie, le tempo ou le volume, le fondu dure 2 à 4 secondes.
- **Automix respecte les morceaux.**
  - Il saute au plus 10 secondes de l'intro du morceau suivant.
  - Il laisse au plus 20 secondes du morceau en cours non jouées.
  - Le morceau en cours joue au moins la moitié de sa durée (ou 30 secondes) avant le mix.
  - Au moins 10 secondes du morceau suivant jouent après le mix.
- **Les applis mobile et TV** ne peuvent changer que le volume : leur Automix utilise donc désormais des fondus courts et nets au lieu d'imiter des effets d'égaliseur. Deux lignes de basse complètes ne jouent plus longtemps ensemble.

**Des morceaux reconnus au son et par leur nom dans la 1.0.5**

- **La radio, les mix et Votre DJ connaissent mieux vos morceaux** : les genres de chaque morceau et les artistes similaires sont recherchés sur MusicBrainz, ListenBrainz et, si le serveur a une clé Last.fm, sur Last.fm, si bien que les morceaux aux tags de genre absents ou vagues tombent eux aussi dans le bon type de musique. Les genres affichés dans votre bibliothèque ne changent pas.
- **Davantage de morceaux sont identifiés par le son** : avec une clé AcoustID et l’identification automatique activée, chaque morceau sans identifiant MusicBrainz est identifié, pas seulement ceux sans tags. Les morceaux avec des tags d’artiste et de titre gardent leur titre.
- **Seule l’identité des morceaux est envoyée** : empreintes acoustiques, identifiants MusicBrainz, artiste et titre. Rien sur vous ni sur ce que vous écoutez.
- **Les administrateurs** peuvent la désactiver, suivre sa progression ou la lancer tout de suite dans **Administration → Paramètres du serveur → Métadonnées → Identification musicale**.

**Une musique qui reste dans son style dans la 1.0.5**

- **La radio, Endless et Votre DJ restent dans le type de musique du départ** : une radio rock ne saute plus vers la dance ou la drum and bass. Ils ne s’élargissent à des styles proches que lorsque votre bibliothèque a trop peu de morceaux de ce type, et **Changer d’ambiance** dans Votre DJ change de style volontairement.
- **Les chansons de Noël ne sont jouées que si vous les demandez** : pas dans la radio, Endless, les Daily Mix, Discover Weekly ni le bouton **Mix** d’une bibliothèque entière, d’un dossier, d’un artiste ou d’un genre. Demandez *« Christmas music »* au DJ, lancez une radio à partir d’un chant de Noël, ou lisez un album ou une playlist. Du 1er décembre au 6 janvier, un **Mix de Noël** apparaît dans **Fait pour vous**.
- **Mix** joue par séries du même style.
- **Les administrateurs** peuvent corriger une erreur avec **Musique de Noël** dans la fenêtre de modification d’un album ou d’un morceau.

**Détection des nouveaux médias dans la 1.0.4**

- **Les nouveaux films et épisodes d’un partage réseau apparaissent en quelques minutes** : les dossiers sur des chemins `\\serveur\partage` et des montages réseau sous Linux sont vérifiés toutes les 15 minutes par défaut (6 heures auparavant), et vous pouvez descendre jusqu’à 5 dans **Administration → Stockage → Interroger toutes les (minutes)**. Une valeur enregistrée auparavant est conservée : baissez-la à cet endroit si elle est encore à 360.
- **Chaque vérification n’analyse que les dossiers modifiés**, pas toute la bibliothèque, et ne ralentit donc pas la lecture en cours.
- **Un dossier de bibliothèque inaccessible au démarrage du serveur** (NAS en veille ou hors ligne, disque pas encore monté) est réessayé toutes les quelques minutes, puis analysé dès qu’il revient. Avant, il n’était plus surveillé jusqu’au redémarrage suivant.

**Confidentialité et sécurité dans la 1.0.3**

- **Les services d’IA hébergés ont besoin de votre accord** : quand votre serveur utilise un service d’IA hébergé (comme OpenAI ou ElevenLabs) pour Demander, le DJ IA ou les résumés, les applications téléphone et TV vous demandent avant qu’il reçoive vos questions, vos demandes au DJ et les titres que vous lisez. Changez votre réponse à tout moment dans **Réglages → Services d’IA**. L’IA qui tourne sur le serveur ou sur le réseau de votre domicile fonctionne comme avant.
- **Demander envoie votre question quand vous appuyez sur rechercher ou Demander**, pas pendant que vous tapez encore.
- **Les serveurs sur Internet doivent utiliser HTTPS** dans les applications téléphone et TV. Sur le réseau de votre domicile, l’application demande avant de se connecter sans chiffrement.

**Correctif de sécurité de la 1.0.2**

- **Windows, mode application de la zone de notification** : seul le compte Windows qui exécute Vibe (et les administrateurs) peut maintenant ouvrir son dossier de données. L’installation laissait tous les utilisateurs du PC le lire et le modifier, y compris la base de données avec les empreintes des mots de passe et les clés des fournisseurs. La mise à jour corrige d’elle-même les autorisations du dossier.
- Lancée depuis un autre compte Windows, l’application de la zone de notification indique maintenant pour quel compte Vibe est configuré au lieu d’essayer de démarrer un serveur qui ne peut pas ouvrir ses données.

**Aussi dans la 1.0.2**

- **L’authentification unique fonctionne de nouveau dans l’application téléphone** : la connexion avec le bouton SSO de votre serveur (Authentik, Keycloak, Google…) échouait depuis la 0.9.21.

**Correctifs de sécurité de la 1.0.1**

- **Associer une TV ou un téléphone avec un code** affiche maintenant l’appareil qui le demande et s’il est sur le réseau de votre domicile avant que vous approuviez, pour qu’un code reçu dans un lien ne puisse pas connecter discrètement l’appareil de quelqu’un d’autre à votre compte.
- **Changer ou réinitialiser un mot de passe supprime aussi le code PIN** : définissez-en un nouveau ensuite dans **Réglages → Sécurité** si vous en utilisez un.
- **Des limites plus strictes pour les liens et les clés API** : un lien média (le `token=` dans l’adresse d’un flux) ne sert qu’à lire, et modifier l’authentification unique, l’écran de connexion ou l’accès à distance demande un administrateur connecté sur un appareil, pas une clé API.
- Les applications téléphone et TV n’envoient plus votre connexion à un fournisseur IPTV quand une chaîne en direct est lue directement chez lui, et les importations, les fichiers de podcasts et les requêtes DLNA sont vérifiés plus strictement.

**Image**

- **Le HDR s’affiche correctement partout** : les aperçus de la barre de lecture et les miniatures d’épisodes des films HDR ont désormais leurs vraies couleurs au lieu d’un aspect gris et délavé.
- **Choisissez comment le HDR est converti en SDR** : onze courbes de tone mapping (BT.2390, BT.2446 Method A, Spline, SMPTE ST 2094, Hable, Reinhard, Möbius, etc.), avec une courbe différente par format HDR si vous le souhaitez.

**Sous-titres**

- **Sous-titres incrustés sur le GPU** : quand un appareil ne peut pas afficher lui-même une piste de sous-titres, les cartes graphiques Intel, AMD et NVIDIA la dessinent désormais dans l’image sans que la vidéo quitte le GPU, et les films 4K sont donc lus de façon fluide. Les sous-titres Blu-ray remplissent aussi correctement une image 4K.
- **Les sous-titres en image deviennent du texte** : les pistes de sous-titres Blu-ray, DVD et DVB peuvent être converties en texte, et les appareils qui ne savent pas les dessiner reçoivent ainsi du texte net au lieu d’images incrustées (Tesseract doit être installé sur le serveur).
- **Filtre de grossièretés et remplacements de mots** pour les sous-titres, par profil, activés par défaut pour les profils Enfants (**Paramètres → Sous-titres**).

**Pour les administrateurs**

- **Plusieurs GPU** : le mode de transcodage **Avancé** liste les GPU dans leur ordre d’utilisation, chacun avec sa propre limite, ses réglages d’encodeur et ses conditions (HDR uniquement, certains codecs, utilisateurs ou bibliothèques…), avec répartition de charge et solutions de repli en cas de panne. Le même GPU peut figurer deux fois avec des réglages différents.
- **Les GPU d’autres ordinateurs** : associez un ordinateur Windows, Linux ou Mac comme **machine de transcodage distante** et son GPU transcode pour ce serveur. Il lit les films depuis le serveur, sans dossier partagé, et s’il disparaît en cours de film, la lecture continue.
- **Détecter le matériel de transcodage** est désormais une tâche planifiée qui refait les tests d’elle-même quand les GPU ou les pilotes changent, et qui teste aussi l’incrustation des sous-titres sur le GPU.
- Le tableau de bord indique quel GPU exécute chaque transcodage, la courbe de tone mapping et l’endroit où les sous-titres sont incrustés.

**Depuis la 0.9.0**

- **Génériques sur Android TV** : l’app Android TV joue désormais elle aussi discrètement le générique d’un film ou d’une série sur sa page, et s’arrête quand vous lancez la lecture ou quittez la page. Désactivable dans **Paramètres → Lecture → TV**.
- **Vos métadonnées d’abord** : les fichiers `.nfo` et les images du dossier d’un titre (`poster.jpg`, `fanart.jpg`, `logo.png`…) l’emportent désormais toujours sur les métadonnées en ligne, à chaque analyse, et les sources en ligne n’écrasent plus ce que dit un NFO (les champs verrouillés l’emportent toujours sur les deux). Un NFO ou une image ajoutés après la première analyse sont pris en compte à l’analyse suivante ou par **Actualiser les métadonnées**, qui relit d’abord le dossier.
- **Génériques et vidéos d’arrière-plan** : la page d’un film ou d’une série joue discrètement son générique (`theme.mp3` ou un dossier `theme-music`) et, sans le son, sa vidéo d’arrière-plan (un dossier `backdrops`). Chacun se désactive dans **Paramètres → Affichage**.
- **La télécommande fonctionne dans le lecteur sur TV** : sur les TV Samsung, LG et Hisense, Haut ou Bas affiche maintenant les commandes du lecteur et les flèches passent de l’une à l’autre, pour atteindre **Audio et sous-titres**, la qualité et les autres boutons (avant, Haut et Bas changeaient le volume et Gauche et Droite avançaient ou reculaient toujours). OK met en pause et affiche les commandes, et Retour les masque avant de quitter le lecteur. Un titre de **Reprendre la lecture** ouvre maintenant sa page avec **Reprendre** sélectionné et les choix audio et sous-titres à côté, au lieu de démarrer directement.
- **Des pages plus légères sur les TV** : sur les TV Samsung, LG et Hisense, les affiches et les images se chargent maintenant à l’approche de l’écran plutôt que toutes à la fois (les TV Samsung plus anciennes téléchargeaient toutes les images de la page), le guide TV et la TV en direct chargent les chaînes par plus petits lots, et l’Accueil, les bibliothèques et la recherche n’envoient aux TV que ce que leurs vignettes affichent. L’Accueil charge environ deux fois moins d’images à l’ouverture, et le guide TV deux fois moins de données.
- **Un accueil plus léger sur les téléviseurs** : Samsung, LG, Hisense et Android TV affichent un accueil plus court (le diaporama à la une, Reprendre, À suivre, les nouveautés, la TV en direct et les recommandations, avec moins de titres par rangée), il s’ouvre donc plus vite et la télécommande se déplace sans à-coups. Le diaporama à la une avance désormais tout seul sur les téléviseurs aussi. Les téléphones, tablettes et ordinateurs gardent l’accueil complet.
- **Navigation à la télécommande plus fluide sur les téléviseurs Samsung, LG et Hisense** : la carte d’aperçu attend désormais 2,5 secondes avant de s’ouvrir, son ouverture et sa fermeture ne figent plus le téléviseur, et Gauche/Droite, carte ouverte, vont au titre suivant au lieu d’entrer dans la carte. Parcourir une grande bibliothèque reste rapide quel que soit le nombre d’affiches chargées, et les appuis faits pendant que le téléviseur était occupé ne s’accumulent plus pour sauter plusieurs titres d’un coup.
- **Bande passante du streaming dans la Vue d’ensemble** : **Administration → Vue d’ensemble** montre ce que le serveur diffuse en ce moment (réseau domestique et à distance), avec un graphique sur 24 heures, et chaque flux dans **En cours de lecture** indique la bande passante qu’il utilise et la vitesse de connexion du spectateur. Sélectionnez le titre d’un flux pour l’ouvrir.
- **Bandes-annonces dans Découvrir** : les films et séries de Découvrir ont un bouton **Bande-annonce**, pour la regarder avant de les demander.
- **Normal ou mix DJ** : le lecteur de musique a un interrupteur visible entre la lecture normale et le mix DJ (fondus et transitions calées sur le rythme), sur l'écran En cours de lecture.
- **Égaliseur** pour la musique dans l'application web et sur les téléviseurs (**En cours de lecture → EQ**), avec des préréglages et vos propres réglages, gardés par appareil.
- **Organisez vos chaînes** : chaque profil peut mettre les chaînes de TV en direct dans son propre ordre (**TV en direct → Organiser**) ; la liste des chaînes, le guide et les rangées TV en direct de l'accueil le suivent sur tous les appareils.
- **Mention explicite pour la musique** : les titres et albums marqués explicites affichent un badge **E** dans l'application, le mini-lecteur, l'écran de verrouillage, CarPlay et Android Auto. Vibe le lit dans les tags des fichiers et sur Deezer.
- **Deezer pour les visuels et les infos musicales** : gratuit et sans clé, il ajoute des photos d'artistes, de grandes pochettes, des genres, des labels et des dates de sortie. Il est activé par défaut (**Admin → Métadonnées**) ; le premier scan après la mise à jour relit les tags de la musique.
- **La radio dans le mini-lecteur** : les stations de radio d'un HDHomeRun ou d'une playlist jouent dans le mini-lecteur de musique comme un morceau, et sont listées dans CarPlay et Android Auto (**Musique → Radio**). Les téléphones et tablettes ont besoin de la mise à jour de l'application pour CarPlay et Android Auto.
- **Les profils enfants ignorent la musique explicite** : les titres marqués explicites sont masqués des profils enfants et ne sont jamais lus, dans les albums, playlists, mix et radios. Chaque profil peut activer ou désactiver **Ignorer la musique explicite** dans ses réglages de profil, et les administrateurs choisissent le réglage par défaut des nouveaux profils enfants (**Admin → Utilisateurs → Réglages des profils**).
- Les machines de transcodage distantes n’exécutent que les commandes nécessaires à un transcodage : leur contrôle des commandes a été renforcé deux fois (mettez aussi à jour les machines, pas seulement le serveur), et le tone mapping libplacebo y fonctionne désormais.
- Une machine qui se reconnecte après une coupure réseau ne laisse plus ses films bloqués ; ils continuent sur l’entrée suivante.
- Avec plusieurs GPU, un repli d’une entrée vers une autre continue la lecture sur tous les appareils (le HEVC n’est jamais envoyé dans un format que le lecteur ne sait pas lire), et le HEVC sur le GPU d’une machine distante est proposé aux appareils capables de le lire.
- Le filtre de grossièretés ne masque plus des mots ordinaires ("curve", le roumain "arse").
- Les films des sources de TV en direct en MKV ou TS sont lus avec leur image et leur durée complète : ils sont vérifiés une fois à la première lecture au lieu d’être pris pour de l’audio.
- Les fichiers de sous-titres dans d’anciens encodages (Windows-1252, ISO-8859) gardent leurs lignes accentuées.
- Le filtre de grossièretés et les remplacements de mots s’appliquent aussi sur Cast et dans le Vibe player de l’application.
- Un film en pause n’oblige plus le serveur à encoder jusqu’à la fin ; changer de qualité reprend là où vous en êtes ; un flux arrêté répond immédiatement au lieu d’attendre 45 secondes.
- Associer une machine de transcodage distante depuis l’ordinateur du serveur affiche son adresse réseau, et non "localhost" ; Copier fonctionne sur les pages en http simple.
- Renommer ou déplacer le dossier d’un film ou d’une série conserve l’état Vu, les points de reprise, les favoris, Ma liste et les collections de chacun.
- Analyses de bibliothèque : les épisodes nommés à la manière de la scène ("S01E05.720p") reçoivent leur vrai titre, les films sans année dans un dossier commun sont des films distincts, une série appelée "Extras" ou un dossier de films "Shorts" ne sont plus masqués, et une série répartie sur deux dossiers de bibliothèque ne forme qu’une série.
- Le filtre Vu et le tri Dernière lecture fonctionnent pour les séries ; Aléatoire ne répète plus de titres pendant le défilement ; les collections ne comptent que ce que chaque profil peut voir.
- TV en direct : une réponse vide d’un fournisseur n’efface plus la liste des chaînes (avec vos numéros et noms) ni ses films ; les nouveaux épisodes des séries de ces sources apparaissent ; les programmes sans heure de fin restent dans le guide.
- Enregistrements : un flux qui coupe en cours de route est repris et raccordé au lieu d’être enregistré incomplet ; le même programme sur deux chaînes est enregistré dans deux fichiers ; les règles de série propres à une chaîne trouvent toutes leurs diffusions.
- Les compilations restent un seul album ; les titres de podcasts affichent leurs apostrophes.
- **Español, Français et Italiano** : l’interface existe désormais aussi en espagnol, en français et en italien (**Paramètres → Affichage → Langue**), et le roumain peut être choisi comme langue préférée des sous-titres et de l’audio.
- **Chaque écran dans votre langue** : plus de 100 endroits qui affichaient encore des mots anglais en espagnol, français, italien et roumain (écrans des playlists et des collections, compteurs de bibliothèque, quotas de demandes, rôles des acteurs et de l’équipe, statistiques du lecteur, listes d’appareils, en-têtes CarPlay et Android Auto, messages d’erreur…) sont désormais traduits, et les phrases ne sont plus assemblées à partir de morceaux en anglais.
- **L’aide dans votre langue** : tous les articles du Centre d’aide existent désormais aussi en espagnol, français, italien et roumain, et la recherche fonctionne dans votre langue.
- La ligne **Raison** du lecteur (dans *Statistiques pour les geeks*) et le tableau de bord d’administration expliquent le transcodage dans votre langue, tout comme la page "Serveur hors ligne".
- Les noms d’appareils ne mélangent plus les langues : les navigateurs se connectent par exemple sous le nom "Chrome · Windows" (les noms existants sont modifiés lors de la mise à jour).
- Les pages d’administration parlent aussi votre langue : le rapport de détection du matériel, le détail de chaque flux sur le tableau de bord, la progression des imports, l’état des téléchargements et ces notes de version.
- **Sous-titres nommés avec une langue** ("Film.English.srt", "Subs/English.srt", "Subs/2_Romanian.srt") : ils sont reconnus, et votre langue de sous-titres préférée les active (avant, ils étaient proposés mais jamais choisis automatiquement). Relancez l’analyse de la bibliothèque pour les prendre en compte.
- **Choisissez l’audio et les sous-titres avant d’appuyer sur Lecture** : la page d’un film ou d’un épisode propose des sélecteurs d’audio et de sous-titres à côté de Lecture (web, TV et application mobile). *Automatique* indique ce que vos préférences choisiraient.
- **Lancer la radio** depuis le titre en cours fonctionne dans les grandes bibliothèques musicales (elle échouait avec « No playable tracks for that seed »).
- **Fait pour vous** : Mix quotidien 1–4 et En boucle chaque jour, Découvertes de la semaine le lundi et Nouveautés sur {{product}} le vendredi, composés à partir de ce que chacun écoute et aime. Ces playlists sont privées et non modifiables, et apparaissent dans une rangée **Fait pour vous** sur l’Accueil, sur la page de la bibliothèque musicale et dans Playlists ; les nouveaux auditeurs voient combien d’écoutes il leur reste pour obtenir chacune. La rangée est activée par défaut ; les administrateurs peuvent la masquer dans **Studio de personnalisation → Rangées de l’accueil**. Voir [Titres likés, playlists partagées et Fait pour vous](help:made-for-you).
- **Titres likés** : chaque titre a un cœur (listes de titres, lecteur de musique, En cours de lecture, file d’attente), et les titres que vous aimez se retrouvent dans une playlist **Titres likés**, les plus récents en premier, en tête de vos playlists.
- **Partagez une playlist** avec tout le monde sur le serveur grâce à **Partager avec tout le monde** sur sa page. Les playlists restent privées tant que vous ne le faites pas (les administrateurs ne les voient pas non plus). Vous pouvez désormais renommer vos playlists et réordonner leurs titres (par glisser-déposer ou avec **Monter** / **Descendre**), et chacun peut **Enregistrer une copie** d’une playlist partagée ou faite pour lui. Les applications Subsonic voient les playlists partagées comme publiques.
- **La radio sur toute votre bibliothèque** : **Lancer la radio**, Votre DJ et les mix choisissent désormais parmi tous les titres que vous pouvez écouter, et non plus dans une partie seulement d’une grande bibliothèque.
- **Nouvelles sorties** (le vendredi) : les nouveaux albums, EP et singles des artistes que vous écoutez et que le serveur n’a pas encore, chacun avec un bouton **Demander** qui affiche ensuite **Demandé** puis **Disponible**.
- Mettez à jour l’application pour téléphone et TV pour avoir les cœurs, Fait pour vous, les Nouvelles sorties et les boutons de partage des playlists ; les playlists partagées, Titres likés et la nouvelle radio fonctionnent déjà avec l’application actuelle.
- **L’écran En cours de lecture tient sur les petits téléphones** : sur les petits iPhone, les boutons lecture, pause et saut ne sortent plus du bas de l’écran En cours de lecture de l’app téléphone ; la pochette rétrécit pour leur laisser la place.
- **Téléchargements par personne** : sur un téléphone ou une tablette partagés, chaque personne et chaque profil ne voit, ne lit et ne supprime que ses propres téléchargements, et sa progression hors ligne est envoyée sur son propre compte. Les téléchargements faits avant cette mise à jour reviennent au titulaire du compte, jamais à un profil Enfants.
- **Corrections dans l’app téléphone et TV** : plus de plantage à l’ouverture depuis un lien ; la musique s’arrête quand vous vous déconnectez ou changez de profil ; la télécommande ne lance plus de musique cachée ; connecter un Chromecast laisse la musique en pause ; En cours de lecture tient sur les téléphones en paysage et les iPad ; les listes se mettent à jour après une modification ; le mini-lecteur ne cache plus les boutons ; l’en-tête du guide TV tient sur les petits téléphones ; les libellés longs passent à la ligne ; l’app se reconnecte seule après une coupure.
- **Corrections sur le web** : les pages de film et d’épisode tiennent de nouveau sur téléphone quand les sélecteurs audio et sous-titres s’affichent ; le menu du morceau (⋯) est visible sur téléphone et accessible à la télécommande ; l’erreur de connexion est traduite.
- **Enregistrements et Subsonic** : les règles de série n’enregistrent que les chaînes que leur propriétaire peut regarder et s’arrêtent s’il perd l’autorisation ; les apps Subsonic ne peuvent plus télécharger quand les téléchargements sont désactivés ; les réglages des podcasts ne s’affichent qu’aux personnes qui peuvent les gérer.
- **iPhone Duo et téléphones pliables** : l’app iPhone est désormais compilée avec le SDK iOS 27.1 ; elle occupe donc les deux écrans de l’iPhone pliable au lieu de tourner dans une petite fenêtre avec des bandes noires. La mise en page suit la largeur et la hauteur de la fenêtre : l’écran extérieur peu haut, le Galaxy Z Fold déplié et l’écran partagé de l’iPad ont la bonne mise en page. Les grands écrans ont une barre de navigation latérale, En cours de lecture occupe tout l’écran et le lecteur vidéo écarte ses commandes du pli quand le téléphone est à moitié plié.
- **Plus simple à utiliser** : zones tactiles plus grandes, prise en charge complète de VoiceOver et TalkBack (y compris l’avance dans les livres audio et les podcasts), couleurs plus lisibles dans tous les thèmes, une option « Comme le système » pour le mode clair/sombre, des libellés sous les boutons d’action des fiches et plus rien sous la caméra ou l’encoche en paysage.
- **Lecteur vidéo** : touchez deux fois le côté gauche ou droit pour avancer ou reculer de 10 secondes ; les balayages de luminosité et de volume ne gênent plus les gestes du système ; le bouton pour passer le générique ne cache plus les commandes.
- **TV** : texte plus grand et marges de sécurité pour les téléviseurs qui rognent les bords de l’image.
- **Android** : le clavier ne cache plus les champs de connexion et d’association, plier le téléphone conserve votre position et le geste retour affiche son aperçu.
- **CarPlay et Android Auto dans votre langue** : les écrans de la voiture (À suivre, messages de chargement et d’erreur, boutons de saut et de vitesse) suivent désormais la langue de l’app, en anglais, roumain, espagnol, français et italien.
- **Confidentialité dans Android Auto** : seuls Android Auto, le centre multimédia de la voiture, l’Assistant Google, le Bluetooth, l’écran de verrouillage et les autres contrôleurs système de confiance peuvent parcourir votre bibliothèque via le service voiture ; les autres apps peuvent mettre en pause et lire, sans rien voir.
- **Messages de connexion traduits** : les messages « Trop de tentatives » et « Compte bloqué » s’affichent désormais dans votre langue sur le web et dans l’app téléphone et TV, avec le nombre de minutes à attendre.
- Chaque client est limité à 1 200 requêtes par minute (bien au-delà d’un usage normal) ; voir `MEDIAMAX_RATE_LIMIT`.
- Les notes de version sont désormais ici, et non plus dans la fenêtre qui s’affichait après une mise à jour.
- Les années s’affichent "2026" partout, et non "2,026".

Consultez [Transcodage matériel et détection du matériel](help:admin-transcoding) pour plus de détails.
