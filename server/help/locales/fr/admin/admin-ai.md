---
title: Fonctionnalités d’IA (modèle de langage, sous-titres automatiques, Demander, résumés)
summary: Connectez un seul modèle de langage pour toutes les fonctionnalités d’IA, générez des sous-titres par reconnaissance vocale la nuit, activez la recherche sémantique et les résumés de séries.
section: admin
audience: admin
keywords: ia, ai, llm, modèle de langage, ollama, openai, groq, gemini, whisper, whisper.cpp, reconnaissance vocale, speech to text, transcription, sous-titres automatiques, générés automatiquement, traduire, traduction, roumain, embeddings, recherche sémantique, demander, ask, résumé, recap, précédemment, fenêtre de nuit
related: admin-transcoding, admin-storage, admin-backups
order: 19
---

**Administration → IA** regroupe tout ce qui touche à l’IA dans {{product}}. Chaque fonctionnalité marche sans modèle
de langage ; un modèle les rend seulement plus intelligentes. Rien ici n’est obligatoire.

## Le modèle de langage {#the-language-model}

Un seul modèle est partagé par le DJ IA, Demander, les résumés et la traduction des sous-titres (auparavant, il se
configurait dans le DJ IA : votre modèle DJ existant a été déplacé ici automatiquement).

- **Ollama** ou un autre serveur auto-hébergé (LM Studio, llama.cpp, LocalAI, vLLM) est gratuit et privé. Un modèle 3B
  suffit pour le DJ et Demander ; pour la **traduction des sous-titres en roumain**, utilisez-en un plus gros (7-8B ou
  plus) ou un service hébergé.
- Les services hébergés avec offre gratuite (Groq, Gemini, OpenRouter, Mistral, Cerebras) ou à très bas prix (DeepSeek,
  OpenAI) demandent une clé API. La clé est en écriture seule : elle n’est plus jamais affichée.
- **Limite quotidienne** compte ensemble les appels de toutes les fonctionnalités. Au-delà de la limite, chaque
  fonctionnalité revient discrètement à son comportement intégré jusqu’à minuit (UTC). 0 signifie aucune limite.
- Appuyez sur **Tester le modèle** après avoir enregistré.

Ce qu’un service hébergé reçoit : les requêtes du DJ avec des titres de chansons, les questions posées à Demander, les
descriptions des épisodes résumés et les lignes de sous-titres à traduire. Rien d’autre de votre bibliothèque.

**Chacun décide.** Un service sur cet ordinateur ou sur le réseau local (Ollama, Piper, un serveur auto-hébergé) est
utilisé pour tout le monde. Un service hébergé n’est utilisé pour quelqu’un qu’après son accord : les applications
téléphone et TV le demandent avant la première utilisation de Demander, du DJ IA ou d’un résumé, en nommant chaque service
hébergé, et chacun peut changer sa réponse dans **Réglages → Services d’IA** de l’application. Tant que quelqu’un n’a pas
répondu dans une application, ses requêtes depuis les applications n’utilisent que les services locaux, ou le
fonctionnement de base de chaque fonction. L’application web continue d’utiliser tous les services pour ceux qui n’ont
pas répondu.

Sous **Fonctionnalités**, vous pouvez activer ou désactiver une à une Demander, les résumés, les sous-titres automatiques
et l’utilisation du modèle par le DJ.

## Sous-titres automatiques {#automatic-subtitles}

La tâche **Générer les sous-titres manquants** est un *dernier recours* : elle ne prend que les titres qui n’ont
toujours aucun sous-titre dans vos langues après que la tâche **Télécharger les sous-titres manquants** a eu 12 heures
pour en trouver un. Elle est désactivée par défaut.

Pour chaque titre, elle prend la piste de dialogue principale (pas les commentaires), la convertit en audio mono 16 kHz,
la découpe aux pauses, applique la reconnaissance vocale à chaque morceau, ajuste le minutage et écrit un fichier SRT.
Si le film est dans une autre langue que celle souhaitée, les lignes sont traduites par lots par le modèle de langage
(le minutage ne quitte jamais le serveur, les retours à la ligne sont conservés, le roumain reçoit de vrais ș et ț).
L’anglais fait exception : whisper traduit vers l’anglais tout seul, sans modèle. Le résultat passe par le même
nettoyage que les sous-titres téléchargés et apparaît dans chaque lecteur sous le nom **Générés automatiquement (IA)**,
après les sous-titres téléchargés et intégrés.

### Moteurs {#engines}

- **whisper.cpp sur ce serveur** (gratuit). Sous Windows, appuyez sur **Télécharger whisper.cpp** pour obtenir le
  programme officiel, puis sur **Télécharger le modèle** choisi. Sous Linux ou macOS, installez whisper.cpp avec votre
  gestionnaire de paquets (par exemple `brew install whisper-cpp`) ou compilez-le. Si `whisper-cli` n’est pas dans le
  PATH, définissez la variable d’environnement `VIBE_WHISPER` avec son chemin complet et redémarrez {{product}} (pour
  des raisons de sécurité, les pages d’administration ne peuvent pas choisir un programme à exécuter). Les anciennes
  versions nomment le programme `main`.
- **API de reconnaissance vocale** : n’importe quel point de terminaison `/audio/transcriptions` compatible OpenAI, par
  exemple un serveur faster-whisper auto-hébergé (`http://localhost:8000/v1`) ou OpenAI.

### Combien de temps sur un CPU ? {#how-long-does-it-take-on-a-cpu}

Chiffres approximatifs pour whisper.cpp sur un processeur de bureau Intel récent à 6 cœurs utilisant 3-4 threads (par
défaut, la moitié de vos cœurs, pour que la lecture reste fluide). Les CPU plus anciens ou de portables peuvent être
2 à 3 fois plus lents. Quick Sync n’aide pas la reconnaissance vocale.

| Modèle | Téléchargement | Vitesse | Un film de 2 heures | Qualité |
|---|---|---|---|---|
| tiny | 75 Mo | ~20-40× le temps réel | ~3-6 min | Approximative ; les noms et les répliques chuchotées en pâtissent |
| base | 142 Mo | ~10-20× le temps réel | ~6-12 min | Bon choix par défaut pour un CPU |
| small | 466 Mo | ~3-6× le temps réel | ~20-40 min | Nettement meilleure |
| medium | 1,5 Go | ~1-2× le temps réel | ~1-2 heures | La meilleure des quatre ; uniquement la nuit |

La traduction ajoute quelques minutes par film avec un modèle hébergé rapide, et peut prendre beaucoup plus longtemps
avec un gros modèle local sur un CPU. Une fenêtre de nuit de 6 heures avec le modèle **base** traite environ 25 à 50
films.

### Fenêtre de nuit, priorité et progression {#night-window-priority-and-progress}

Les tâches ne démarrent que dans la fenêtre de nuit (par défaut 01:00-07:00, heure du serveur), une à la fois, avec une
faible priorité de processus. À la fin de la fenêtre, la tâche en cours se met en pause et reprend la nuit suivante à
partir du dernier morceau terminé ; un redémarrage fait de même. **Exécuter maintenant** traite la file d’attente tout
de suite, sans tenir compte de la fenêtre. La page IA affiche la file d’attente, la tâche en cours avec sa progression
et une estimation du temps restant, ainsi que ce qui a été fait récemment (avec la raison quand un titre a été ignoré,
par exemple « nécessite un modèle de langage pour traduire »).

Vous pouvez aussi générer un seul titre à la demande : ouvrez **Trouver des sous-titres en ligne** sur sa page et
choisissez **Générer avec l’IA**.

## Demander {#ask}

Demander permet de chercher avec ses propres mots, en anglais ou en roumain, depuis la page de recherche (web, TV et
téléphone) : *"something funny under 90 minutes we haven't seen"*, *"comedii românești din anii 2000"*, *"like Inception
but lighter"*. Un analyseur intégré comprend instantanément la durée, les décennies et années, les genres et ambiances,
vu ou non, les notes, la langue parlée, les personnes et « comme ⟨titre⟩ ». Quand il ne peut pas interpréter chaque mot
et qu’un modèle est connecté, le modèle transforme la question en un filtre du même type (vérifié strictement avant
d’être utilisé). Les résultats respectent toujours l’accès aux bibliothèques et le contrôle parental de chaque
utilisateur.

La **correspondance sémantique** (facultative) compare aussi la question aux synopsis et aux accroches, pour que des
descriptions comme *"that heist film with red jumpsuits"* fonctionnent. Activez-la, choisissez d’où viennent les
embeddings, enregistrez, et la tâche **Créer les embeddings de recherche** traite votre bibliothèque en arrière-plan :

- **Ce serveur** : un petit modèle anglais (environ 25 Mo) téléchargé à la première utilisation et exécuté sur le CPU
  avec le même moteur que le karaoké IA. Comptez environ 10 à 20 minutes pour 20 000 films, une seule fois.
- **Le serveur du modèle de langage** : son point de terminaison d’embeddings, par exemple `nomic-embed-text` ou
  `bge-m3` sur Ollama. Les modèles multilingues gèrent mieux les questions en roumain.

## Résumés {#recaps}

Quand quelqu’un revient à une série après une pause (7 jours par défaut) ou commence une nouvelle saison, la page de
l’épisode et le début de la lecture proposent une carte **Précédemment dans…**. Elle est construite uniquement à partir des
épisodes que cette personne a déjà vus avant celui qu’elle s’apprête à lire, jamais des suivants. Avec un modèle, c’est
un court résumé de 3 à 5 phrases ; sans modèle, c’est une liste soignée des descriptions de ces épisodes. Si l’épisode a
un marqueur de résumé, **Lire le clip récapitulatif** lit uniquement cette partie. Les résumés sont mis en cache par
personne et par épisode.
