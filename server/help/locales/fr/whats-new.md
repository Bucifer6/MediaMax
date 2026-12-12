---
title: Nouveautés de {{product}} {{version}}
version: 1.0.27
---

**Première configuration et mots de passe enregistrés plus sûrs dans 1.0.27**

- **Configurer un nouveau serveur demande un code de configuration, sauf si vous l’ouvrez depuis votre réseau domestique.** Ouverte avec l’adresse du serveur sur votre réseau domestique, la configuration fonctionne comme avant. Ouverte autrement (votre domaine, ou depuis internet), l’étape du compte administrateur demande un code de configuration à usage unique. L’installateur l’affiche à la fin, et Vibe l’écrit dans son journal et dans `setup-code.txt` dans son dossier de données. Cinq codes faux bloquent cette adresse pendant 15 minutes. Personne n’arrivant le premier sur un nouveau serveur ne peut se l’approprier, pas même avec une page web qui fait pointer son propre nom vers votre serveur.
- **Une session volée ne peut plus ajouter de mot de passe, de PIN ni de validation en deux étapes à un compte qui n’en a pas.** Les comptes en authentification unique (single sign-on) et les profils de la maison sans mot de passe doivent s’être connectés sur cet appareil dans les 10 dernières minutes pour en ajouter un (par single sign-on, pour un compte single sign-on). Sinon Vibe vous demande de vous déconnecter et de vous reconnecter.
- **Les clés et mots de passe enregistrés restent liés à l’adresse pour laquelle ils ont été enregistrés.** Quand vous changez l’adresse de Radarr, Sonarr, Bazarr, d’un service d’IA, d’un service de notifications, de Home Assistant, du single sign-on, d’une source Live TV, du tableau de bord de sécurité ou d’un import Emby, Jellyfin ou Plex, Vibe redemande la clé ou le mot de passe au lieu d’envoyer celui enregistré à la nouvelle adresse. Un nouveau chemin sur le même serveur le conserve. Les réglages des plugins ne sont pas encore couverts.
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

- **Pages des extensions et liens multimédias** : les pages d’administration des extensions utilisent des autorisations temporaires valables uniquement pour cette extension. Les liens multimédias (ceux qu’ouvrent les lecteurs et les appareils Cast) ne permettent plus de modifier les profils ni les avatars, ni de faire ce que seul un administrateur peut faire.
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
- **Limite de flux pour les sources externes** : un flux d’une source externe compte désormais dans la limite de flux du compte tant qu’il est lu, et apparaît dans En cours de lecture et Activité.
- **Messages de connexion traduits** : les messages « Trop de tentatives » et « Compte bloqué » s’affichent désormais dans votre langue sur le web et dans l’app téléphone et TV, avec le nombre de minutes à attendre.
- Chaque client est limité à 1 200 requêtes par minute (bien au-delà d’un usage normal) ; voir `MEDIAMAX_RATE_LIMIT`.
- Les notes de version sont désormais ici, et non plus dans la fenêtre qui s’affichait après une mise à jour.
- Les années s’affichent "2026" partout, et non "2,026".

Consultez [Transcodage matériel et détection du matériel](help:admin-transcoding) pour plus de détails.
