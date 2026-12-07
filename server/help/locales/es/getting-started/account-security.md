---
title: Tu cuenta, tu contraseña y la verificación en dos pasos
summary: Cambia tu contraseña, activa la verificación en dos pasos y cierra la sesión de los dispositivos que ya no usas.
section: getting-started
audience: everyone
keywords: contraseña, password, 2fa, verificación en dos pasos, autenticación en dos pasos, two-factor, totp, autenticador, authenticator, códigos de recuperación, seguridad, dispositivos, cerrar sesión, clave de api, api key, subsonic
related: profiles, login-problems, apps-and-devices
order: 4
---

Todo esto está en **Ajustes**. Las sesiones de perfil no tienen estas opciones: cambia primero al perfil del titular de la cuenta.

## Cambiar tu contraseña {#changing-your-password}

Abre **Ajustes → Seguridad**, escribe tu contraseña actual y la nueva dos veces, y elige **Cambiar contraseña**. Los demás dispositivos siguen con la sesión iniciada; cierra su sesión en **Ajustes → Dispositivos** si crees que alguien más conoce la contraseña antigua.

## Verificación en dos pasos {#two-factor-sign-in}

La verificación en dos pasos te pide, además de tu contraseña, un código de 6 dígitos de una app de autenticación (como Google Authenticator, Microsoft Authenticator, 1Password o Aegis).

1. Ve a **Ajustes → Seguridad → Verificación en dos pasos** y actívala.
2. Escanea el código QR con tu app de autenticación y escribe el código que muestra.
3. **Guarda los códigos de recuperación** en un lugar seguro. Cada uno funciona una vez si pierdes el teléfono.

Al iniciar sesión se te pedirá el código. Si el reloj de tu teléfono no está en hora, los códigos se rechazan: pon la hora en automático. Si pierdes tanto el teléfono como los códigos de recuperación, pide al administrador del servidor que restablezca la verificación en dos pasos de tu cuenta.

## Dispositivos con la sesión iniciada {#signed-in-devices}

**Ajustes → Dispositivos** muestra todos los navegadores y apps que tienen la sesión iniciada en tu cuenta, con la última vez que se usaron. Elige un dispositivo para cerrar su sesión; tendrá que volver a iniciarla.

## Apps de música y claves de API {#music-apps-and-api-keys}

**Ajustes → Seguridad** también tiene **Claves de API** (para herramientas y scripts) y los datos para apps de música compatibles con Subsonic, como Symfonium o Feishin. Con la verificación en dos pasos activada, inicia sesión en las apps de música con una clave de API en lugar de tu contraseña.

## Demasiadas contraseñas incorrectas {#too-many-wrong-passwords}

Tras 5 contraseñas incorrectas seguidas, la cuenta se bloquea durante 15 minutos, sea cual sea el dispositivo desde el que se hicieron los intentos. Consulta [No puedo iniciar sesión o mi cuenta está bloqueada](help:login-problems).

## Eliminar tu cuenta {#deleting-your-account}

**Ajustes → Seguridad → Eliminar mi cuenta** (en las apps del móvil y la tableta: **Ajustes → Seguridad de la cuenta**) elimina tu cuenta de este servidor, con sus perfiles, historial, listas, playlists, valoraciones y ajustes. Escribe tu contraseña para confirmar; si entras con inicio de sesión único, escribe tu nombre de usuario. No se puede deshacer.

El único administrador no puede eliminar su propia cuenta: haz administrador a otra persona primero. Los perfiles los elimina la cuenta a la que pertenecen, en **Ajustes → Perfiles**. Los administradores pueden eliminar cualquier cuenta en **Administración → Usuarios**.
