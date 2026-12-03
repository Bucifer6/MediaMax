---
title: Pluginuri
summary: Instalează pluginuri din depozite pentru a adăuga notificări, furnizori de metadate, sarcini programate și multe altele.
section: admin
audience: admin
keywords: pluginuri, plugins, extensii, depozit, repository, catalog, instalare, actualizare, setări, dezvoltator
related: admin-metadata, admin-home-assistant
order: 15
---

**Administrare → Pluginuri** are trei file:

| Filă | La ce folosește |
|---|---|
| **Instalate** | Pluginurile de pe acest server: deschide unul ca să-i schimbi setările, să-l actualizezi, să-l dezactivezi sau să-l elimini. |
| **Catalog** | Pluginurile oferite de depozitele tale. Le instalezi cu un singur clic. |
| **Depozite** | URL-urile depozitelor de pluginuri din care provine catalogul. |

Pluginurile pot adăuga servicii de notificare, furnizori de metadate, sarcini programate, rute API suplimentare și pagini de setări.

## Siguranță {#safety}

Un plugin rulează în interiorul serverului, cu aceleași drepturi de acces ca {{product}}: îți poate citi bibliotecile și setările. Instalează doar pluginuri din surse în care ai încredere și adaugă doar depozite în care ai încredere.

## Scrie-ți propriul plugin {#writing-your-own}

Pluginurile sunt pachete JavaScript mici. Vezi `docs/PLUGINS.md` și exemplele din `plugins/examples` din codul sursă {{product}}.
