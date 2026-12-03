---
title: Plugin
summary: Installa plugin dai repository per aggiungere notifiche, provider di metadati, attività pianificate e altro.
section: admin
audience: admin
keywords: plugin, plugins, estensioni, repository, catalogo, installa, aggiorna, impostazioni, sviluppatore
related: admin-metadata, admin-home-assistant
order: 15
---

**Amministrazione → Plugin** ha tre schede:

| Scheda | A cosa serve |
|---|---|
| **Installati** | I plugin presenti su questo server: aprine uno per cambiarne le impostazioni, aggiornarlo, disattivarlo o rimuoverlo. |
| **Catalogo** | I plugin offerti dai tuoi repository. Si installano con un clic. |
| **Repository** | Gli URL dei repository di plugin da cui proviene il catalogo. |

I plugin possono aggiungere servizi di notifica, provider di metadati, attività pianificate, route API aggiuntive e pagine di impostazioni.

## Sicurezza {#safety}

Un plugin viene eseguito all'interno del server con gli stessi accessi di {{product}}: può leggere le tue librerie e le tue impostazioni. Installa solo plugin da fonti di cui ti fidi e aggiungi solo repository di cui ti fidi.

## Scrivere un plugin {#writing-your-own}

I plugin sono piccoli pacchetti JavaScript. Vedi `docs/PLUGINS.md` e gli esempi in `plugins/examples` nel codice sorgente di {{product}}.
