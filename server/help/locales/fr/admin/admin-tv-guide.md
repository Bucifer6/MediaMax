---
title: Sources du guide TV et correspondance des chaînes
summary: Ajoutez des sources de guide (EPG) et associez-y vos chaînes.
section: admin
audience: admin
keywords: guide tv, guide des programmes, epg, xmltv, schedules direct, guide hdhomerun, iptv-org, epg.pw, correspondance, correspondance des chaînes, matching, décalage horaire, time shift, fuseau horaire, guide manquant, suggestions
related: admin-live-tv, live-tv-problems, live-tv
order: 9
---

**Administration → Guide TV** comporte deux onglets : **Sources de guide** et **Correspondance du guide**.

## Sources de guide {#guide-sources}

| Type | Remarques |
|---|---|
| **URL XMLTV** ou **fichier** | N’importe quel guide XMLTV (gzip et xz sont détectés). Les fichiers nécessitent un chemin absolu sur le serveur. |
| **Préréglage communautaire** | Guides gratuits d’iptv-org et d’epg.pw par pays. Gérés par des bénévoles, leur disponibilité varie donc. |
| **Schedules Direct** | Programmes précis pour les États-Unis et le Canada, et plus encore (environ 35 $ par an). Ajoutez des grilles de chaînes par pays et code postal. |
| **HDHomeRun** | Le guide de SiliconDust pour votre tuner, gratuit pour les propriétaires. |
| **Guide du fournisseur** | Le guide de votre fournisseur IPTV, ou celui d’un récepteur TVHeadend ou Enigma2. Créé automatiquement. |

Chaque chaîne prend ses programmes dans le guide de plus haute priorité qui a des données pour elle ; les guides de priorité inférieure comblent les trous. Un guide peut s’appliquer à toutes les sources en direct ou seulement à certaines. Un guide dont le téléchargement échoue conserve ses données précédentes, de sorte que le guide n’est jamais vide ; l’erreur s’affiche sur sa carte.

## Correspondance du guide {#guide-matching}

La correspondance s’exécute après chaque actualisation du guide. Les correspondances avec un indice de confiance de 80 % ou plus sont appliquées automatiquement ; celles entre 50 % et 80 % restent en attente sous forme de suggestions.

- Filtrez par **Sans correspondance**, **confiance faible** ou **Guide manquant**.
- **Accepter toutes les suggestions** quand elles semblent justes.
- Ouvrez une chaîne pour chercher dans la liste des chaînes de chaque guide, prévisualiser le programme en cours et le suivant, définir un **Décalage horaire** (± heures), indiquer **Aucun guide** ou revenir au mode automatique.

Les choix manuels sont conservés lors des actualisations.

## Les horaires sont faux {#times-are-wrong}

- Un guide entier est décalé de plusieurs heures : définissez un fuseau horaire spécifique pour ce guide (par exemple `Europe/London`).
- Une seule chaîne est décalée (par exemple une chaîne « +1 ») : définissez un décalage horaire pour cette chaîne dans l’éditeur de correspondance.
