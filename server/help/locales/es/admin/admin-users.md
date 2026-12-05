---
title: Usuarios, permisos, invitaciones y perfiles
summary: Añade usuarios, invita a gente con un enlace, define lo que puede hacer cada cuenta y gestiona los perfiles y los perfiles infantiles.
section: admin
audience: admin
keywords: usuarios, agregar usuario, añadir usuario, invitar, invitación, enlace de invitación, permisos, acceso a bibliotecas, límite de clasificación, control parental, niños, infantil, perfiles, transmisiones, transcodificación, solo en casa, descargas, tv en directo, dvr, gestor de solicitudes, deshabilitar, restablecer dos pasos, two-factor, 2fa, sso, oidc
related: profiles, admin-requests, admin-setup
order: 3
---

## Añadir personas {#adding-people}

- **Agregar usuario** (**Administración → Usuarios**): crea tú mismo una cuenta y dale la contraseña a la persona.
- **Invitaciones** (**Administración → Invitaciones → Nueva invitación**): crea un enlace que la persona abre para crear su propia cuenta. Elige qué **Los usuarios nuevos obtienen**, cuánto tiempo funciona el enlace (**Caduca tras**: 1, 7, 30 o 90 días, o nunca) y los **Usos máximos**. Después pulsa **Copiar enlace** y envíalo.
- **Inicio de sesión único (SSO)**: **Administración → Ajustes del servidor → SSO** permite que la gente inicie sesión con tu proveedor OpenID Connect (Authentik, Authelia, Keycloak…).

## Permisos {#permissions}

Abre un usuario en **Administración → Usuarios** para configurar:

| Ajuste | Efecto |
|---|---|
| **Administrador** | Acceso completo a los ajustes del servidor, los usuarios y la marca. |
| **Acceso a bibliotecas** | Qué bibliotecas ve el usuario. |
| **Clasificación máxima de contenido** | Los títulos con una clasificación superior se ocultan. **Ocultar títulos sin clasificar** oculta los títulos sin clasificación. |
| **TV en directo**, **Grabación en DVR**, **Descargas** | Activa o desactiva cada función. |
| **Permitir transcodificación** | Si está desactivado, solo se permite la reproducción directa. |
| **Permitir streaming fuera de la red doméstica** | Si está desactivado, la cuenta solo funciona en casa. |
| **Máximo de transmisiones simultáneas** | Vacío para ilimitado. Lo comparten todos los perfiles de la cuenta. |
| **Permisos de solicitud** y cuota | Por tipo (películas, series, 4K, música, libros): *No*, *Pedir* o *Automática* (aprobación automática). |
| **Gestionar solicitudes** | Aprueba y rechaza las solicitudes de todos sin ser administrador. |
| **Deshabilitado** | Impide iniciar sesión y revoca el acceso. |

Selecciona varios usuarios para editarlos con **Edición masiva**, y usa **Permisos predeterminados** para las cuentas nuevas. El menú **Más** tiene **Restablecer autenticación en dos pasos** para quien haya perdido su app de autenticación.

## Perfiles {#profiles}

Los titulares de las cuentas añaden los perfiles ellos mismos (**Ajustes → Perfiles**). En **Administración → Usuarios**, los perfiles aparecen bajo su titular. **Ajustes del perfil** configura:

- **Perfiles por cuenta** (6 por defecto) y si se permiten perfiles o no;
- **Límite de clasificación predeterminado para perfiles infantiles** si los nuevos perfiles infantiles ocultan los títulos sin clasificar y si **omiten la música explícita** (activado por defecto: las canciones marcadas como explícitas se ocultan y nunca suenan; cada perfil tiene su propio interruptor **Omitir música explícita**);
- **Los perfiles infantiles pueden ver TV en vivo** (los canales no tienen clasificación por edades, así que está desactivado por defecto).

Un perfil nunca obtiene más que su titular: gana el límite de clasificación más estricto y el acceso a bibliotecas es un subconjunto del del titular.

## Perfiles sin contraseña {#passwordless-profiles}

**Administración → Ajustes del servidor → General → Permitir perfiles sin contraseña** permite abrir desde el selector de perfiles las cuentas sin contraseña que no son de administrador, opcionalmente con un PIN. Los administradores siempre necesitan una contraseña.
