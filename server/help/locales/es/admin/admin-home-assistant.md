---
title: Home Assistant y hogar inteligente
summary: Muestra lo que se está reproduciendo en Home Assistant por MQTT, un webhook o REST, y lanza automatizaciones como atenuar las luces.
section: admin
audience: admin
keywords: home assistant, hogar inteligente, domótica, mqtt, descubrimiento, discovery, webhook, rest, sensor, automatización, luces, reproduciendo ahora, now playing, broker
related: admin-plugins, admin-storage
order: 12
---

Los ajustes están en **Administración → Hogar inteligente**. Elige una de estas tres formas:

## MQTT (recomendado) {#mqtt-recommended}

Activa **Publicar en Home Assistant por MQTT** e introduce la **URL del broker**, el **Nombre de usuario** y la **Contraseña** (usa **Usar TLS** si el broker está cifrado); después pulsa **Probar conexión** y guarda. Con el descubrimiento MQTT, Home Assistant crea las entidades por sí solo: *Reproduciendo ahora*, *Transmisiones activas*, *Transcodificaciones*, *Ancho de banda de streaming*, *Alguien está viendo*, *Añadido recientemente*, un botón *Escanear bibliotecas* y un evento de reproducción. **Un sensor "Reproduciendo ahora" por dispositivo** añade un sensor para cada TV o teléfono, para que las automatizaciones puedan reaccionar a una sola habitación.

Solo tienes que cambiar **Prefijo de descubrimiento** (normalmente `homeassistant`) y **Tema base** si los has cambiado en Home Assistant.

## Webhook (sin necesidad de MQTT) {#webhook-no-mqtt-needed}

En Home Assistant, crea una automatización con un desencadenante **Webhook** y copia su ID. Después introduce aquí tu **URL de Home Assistant** y el **ID del webhook** y añade el webhook. {{product}} envía una llamada de prueba y, a partir de ahí, un evento cuando la reproducción empieza, se pausa, se reanuda o se detiene y cuando llega contenido nuevo. El webhook aparece en **Ajustes del servidor → Webhooks**, donde puedes cambiar sus eventos.

## Sensor REST {#rest-sensor}

Home Assistant puede consultar periódicamente el endpoint de reproducción actual con una clave de API (**Ajustes → Seguridad → Claves de API**). La página muestra YAML listo para pegar.

## Ejemplo: atenuar las luces {#example-dim-the-lights}

Usa como desencadenante que el sensor "Reproduciendo ahora" de la TV del salón cambie a *playing* y baja las luces; vuelve a subirlas con *paused* o *idle*. Tienes ejemplos completos en la documentación del servidor (`docs/HOME_ASSISTANT.md`).
