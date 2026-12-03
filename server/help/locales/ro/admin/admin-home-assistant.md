---
title: Home Assistant și casa inteligentă
summary: Afișează în Home Assistant ce se redă prin MQTT, un webhook sau REST și declanșează automatizări, de exemplu reducerea luminilor.
section: admin
audience: admin
keywords: home assistant, casă inteligentă, smart home, mqtt, descoperire, discovery, webhook, rest, senzor, sensor, automatizare, automation, lumini, se redă acum, now playing, broker
related: admin-plugins, admin-storage
order: 12
---

Setările se află în **Administrare → Casă inteligentă**. Alege una dintre cele trei metode:

## MQTT (recomandat) {#mqtt-recommended}

Activează **Publică în Home Assistant prin MQTT** și introdu **URL broker**, **Nume de utilizator** și **Parolă** (folosește **Folosește TLS** pentru un broker criptat), apoi **Testează conexiunea** și salvează. Cu descoperirea MQTT, Home Assistant creează singur entitățile: *Now playing*, *Active streams*, *Transcodes*, *Streaming bandwidth*, *Someone is watching*, *Recently added*, un buton *Scan libraries* și un eveniment de redare. **Un senzor „Now playing” per dispozitiv** adaugă câte un senzor pentru fiecare televizor sau telefon, astfel încât automatizările să poată reacționa la o singură cameră.

**Prefix de descoperire** (de obicei `homeassistant`) și **Topic de bază** trebuie schimbate doar dacă le-ai schimbat în Home Assistant.

## Webhook (fără MQTT) {#webhook-no-mqtt-needed}

În Home Assistant, creează o automatizare cu un declanșator **Webhook** și copiază-i ID-ul. Apoi introdu aici **URL Home Assistant** și **ID webhook** și adaugă webhookul. {{product}} trimite un apel de test și, de atunci încolo, câte un eveniment când redarea pornește, se pune pe pauză, continuă sau se oprește și când apare media nouă. Webhookul apare în **Setări server → Webhookuri**, unde îi poți schimba evenimentele.

## Senzor REST {#rest-sensor}

Home Assistant poate interoga endpointul „se redă acum” cu o cheie API (**Setări → Securitate → Chei API**). Pagina îți arată YAML gata de lipit.

## Exemplu: redu luminile {#example-dim-the-lights}

Declanșează la schimbarea senzorului „Now playing” al televizorului din sufragerie în *playing* și redu luminile; ridică-le din nou la *paused* sau *idle*. Exemple complete găsești în documentația serverului (`docs/HOME_ASSISTANT.md`).
