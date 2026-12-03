---
title: Plugins
summary: Instala plugins desde repositorios para añadir notificaciones, proveedores de metadatos, tareas programadas y más.
section: admin
audience: admin
keywords: plugins, complementos, extensiones, repositorio, catálogo, instalar, actualizar, ajustes, desarrollador
related: admin-metadata, admin-home-assistant
order: 15
---

**Administración → Plugins** tiene tres pestañas:

| Pestaña | Para qué sirve |
|---|---|
| **Instalados** | Los plugins de este servidor: abre uno para cambiar sus ajustes, actualizarlo, desactivarlo o quitarlo. |
| **Catálogo** | Los plugins que ofrecen tus repositorios. Se instalan con un clic. |
| **Repositorios** | Las URL de los repositorios de plugins de los que sale el catálogo. |

Los plugins pueden añadir servicios de notificaciones, proveedores de metadatos, tareas programadas, rutas de API adicionales y páginas de ajustes.

## Seguridad {#safety}

Un plugin se ejecuta dentro del servidor con el mismo acceso que el propio {{product}}: puede leer tus bibliotecas y tus ajustes. Instala solo plugins de fuentes de confianza y añade solo repositorios en los que confíes.

## Escribir tus propios plugins {#writing-your-own}

Los plugins son pequeños paquetes de JavaScript. Consulta `docs/PLUGINS.md` y los ejemplos de `plugins/examples` en el código fuente de {{product}}.
