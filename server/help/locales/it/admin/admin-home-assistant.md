---
title: Home Assistant e casa intelligente
summary: Mostra cosa è in riproduzione in Home Assistant tramite MQTT, un webhook o REST e avvia automazioni come abbassare le luci.
section: admin
audience: admin
keywords: home assistant, casa intelligente, smart home, domotica, mqtt, discovery, webhook, rest, sensore, automazione, luci, in riproduzione, now playing, broker
related: admin-plugins, admin-storage
order: 12
---

Le impostazioni si trovano in **Amministrazione → Casa intelligente**. Scegli uno dei tre metodi:

## MQTT (consigliato) {#mqtt-recommended}

Attiva **Pubblica su Home Assistant tramite MQTT** e inserisci **URL del broker**, **Nome utente** e **Password** (usa **Usa TLS** per un broker cifrato), poi premi **Verifica connessione** e salva. Con la MQTT discovery, Home Assistant crea le entità da solo: *In riproduzione*, *Stream attivi*, *Transcodifiche*, *Banda di streaming*, *Qualcuno sta guardando*, *Aggiunti di recente*, un pulsante *Scansiona librerie* e un evento di riproduzione. **Un sensore “In riproduzione” per dispositivo** aggiunge un sensore per ogni TV o telefono, così le automazioni possono reagire a una singola stanza.

**Prefisso discovery** (di solito `homeassistant`) e **Topic di base** vanno cambiati solo se li hai modificati in Home Assistant.

## Webhook (senza MQTT) {#webhook-no-mqtt-needed}

In Home Assistant, crea un'automazione con un trigger **Webhook** e copiane l'ID. Poi inserisci qui il tuo **URL di Home Assistant** e l'**ID webhook** e aggiungi il webhook. {{product}} invia una chiamata di prova e da quel momento un evento quando la riproduzione inizia, va in pausa, riprende o si ferma e quando arrivano nuovi contenuti. Il webhook compare in **Impostazioni del server → Webhook**, dove puoi modificarne gli eventi.

## Sensore REST {#rest-sensor}

Home Assistant può interrogare periodicamente l'endpoint "in riproduzione" con una chiave API (**Impostazioni → Sicurezza → Chiavi API**). La pagina mostra il YAML pronto da incollare.

## Esempio: abbassare le luci {#example-dim-the-lights}

Usa come trigger il sensore "In riproduzione" della TV del soggiorno che passa a *playing* e abbassa le luci; rialzale quando passa a *paused* o *idle*. Trovi esempi completi nella documentazione del server (`docs/HOME_ASSISTANT.md`).
