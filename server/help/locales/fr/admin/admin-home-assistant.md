---
title: Home Assistant et maison connectée
summary: Afficher ce qui est en cours de lecture dans Home Assistant via MQTT, un webhook ou REST, et déclencher des automatisations comme baisser la lumière.
section: admin
audience: admin
keywords: home assistant, maison connectée, domotique, smart home, mqtt, découverte, discovery, webhook, rest, capteur, sensor, automatisation, lumières, éclairage, en cours de lecture, broker
related: admin-plugins, admin-storage
order: 12
---

Les réglages se trouvent dans **Administration → Maison connectée**. Choisissez l’une des trois méthodes :

## MQTT (recommandé) {#mqtt-recommended}

Activez **Publier vers Home Assistant via MQTT** et saisissez l’**URL du broker**, le **Nom d’utilisateur** et le **Mot de passe** (cochez **Utiliser TLS** pour un broker chiffré), puis **Tester la connexion** et enregistrez. Grâce à la découverte MQTT, Home Assistant crée lui-même les entités : *En cours de lecture*, *Flux actifs*, *Transcodages*, *Bande passante de streaming*, *Quelqu’un regarde*, *Ajouts récents*, un bouton *Analyser les bibliothèques* et un événement de lecture. **Un capteur « En cours de lecture » par appareil** ajoute un capteur pour chaque TV ou téléphone, afin que les automatisations puissent réagir pièce par pièce.

Le **Préfixe de découverte** (normalement `homeassistant`) et le **Topic de base** ne doivent être modifiés que si vous les avez changés dans Home Assistant.

## Webhook (sans MQTT) {#webhook-no-mqtt-needed}

Dans Home Assistant, créez une automatisation avec un déclencheur **Webhook** et copiez son ID. Saisissez ensuite ici l’**URL de Home Assistant** et l’**ID du webhook**, puis ajoutez le webhook. {{product}} envoie un appel de test, puis un événement chaque fois qu’une lecture démarre, est mise en pause, reprend ou s’arrête, et lorsque de nouveaux médias arrivent. Le webhook apparaît dans **Paramètres du serveur → Webhooks**, où vous pouvez modifier ses événements.

## Capteur REST {#rest-sensor}

Home Assistant peut interroger le point de terminaison « en cours de lecture » avec une clé API (**Paramètres → Sécurité → Clés API**). La page affiche un YAML prêt à coller.

## Exemple : baisser la lumière {#example-dim-the-lights}

Déclenchez sur le passage du capteur « En cours de lecture » de la TV du salon à *playing*, et baissez les lumières ; remontez-les sur *paused* ou *idle*. Des exemples complets se trouvent dans la documentation du serveur (`docs/HOME_ASSISTANT.md`).
