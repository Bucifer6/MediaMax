---
title: Instalar las apps e iniciar sesión en una TV
summary: Usa {{product}} en un navegador, en teléfonos, en TV Samsung y LG, Android TV, Fire TV y Apple TV, e inicia sesión con un código.
section: getting-started
audience: everyone
keywords: app, aplicación, instalar, iphone, ipad, android, samsung, tizen, lg, webos, android tv, fire tv, apple tv, código, vincular, iniciar sesión con código, dirección del servidor, carplay, android auto, televisor
related: tv-navigation, remote-buttons, account-security
order: 5
---

## En un navegador {#in-a-browser}

Abre la dirección del servidor en cualquier navegador moderno (Chrome, Edge, Firefox, Safari). Funciona en ordenadores, tabletas y teléfonos. Si no tienes la dirección, pídesela a tu administrador.

## Teléfonos y tabletas (iOS, Android) {#phones-and-tablets-ios-android}

Instala la app que te indique tu administrador, ábrela, escribe la dirección del servidor (por ejemplo `https://media.example.com`) e inicia sesión. La app también tiene **Descargas** para ver sin conexión, Chromecast y AirPlay, y CarPlay y Android Auto para la música.

## TV {#tvs}

| TV o dispositivo | Cómo |
|---|---|
| **Samsung (Tizen)**, **LG (webOS)** | Instala la app de TV que te dé tu administrador, escribe la dirección del servidor una vez e inicia sesión. |
| **Android TV, Google TV, Fire TV** | Instala la app de TV (o abre la dirección del servidor en el navegador de la TV). |
| **Apple TV** | Instala la app de Apple TV, si tu administrador publica una. |
| **Cualquier navegador de TV o decodificador** | Abre la dirección del servidor con `?tv=1` al final, por ejemplo `http://192.168.1.10:8484/?tv=1`. El modo TV se recuerda. |

## Iniciar sesión con un código {#signing-in-with-a-code}

Escribir una contraseña con el mando es lento, así que en las TV puedes iniciar sesión con un código corto:

1. En la TV, elige **Usar tu teléfono** (o **Vincular con código**). Aparece un código de 4 o más letras y números.
2. En un teléfono u ordenador donde ya hayas iniciado sesión, ve a **Ajustes → Vincular dispositivo** (en el menú de la cuenta: **Vincular un dispositivo**) o abre la dirección que aparece en la TV, que termina en `/link`. En la app del teléfono es **Ajustes → Vincular una TV**.
3. Escribe el código y elige **Vincular dispositivo**. La TV inicia sesión sola en unos segundos.

Si el código ha caducado, elige **Nuevo código** en la TV. Los perfiles no pueden vincular dispositivos: cambia antes al titular de la cuenta.

## Cerrar sesión en un dispositivo {#signing-out-a-device}

¿Has perdido un teléfono o vendido una TV? Cierra su sesión desde **Ajustes → Dispositivos** en cualquier otro dispositivo.
