---
title: Usuarios, permisos, invitaciones y perfiles
summary: Añade usuarios, invita a gente con un enlace, define lo que puede hacer cada cuenta y gestiona los perfiles y los perfiles infantiles.
section: admin
audience: admin
keywords: usuarios, agregar usuario, añadir usuario, invitar, invitación, enlace de invitación, permisos, acceso a bibliotecas, límite de clasificación, etiquetas bloqueadas, etiquetas permitidas, horario de visualización, control parental, niños, infantil, perfiles, transmisiones, transcodificación, solo en casa, descargas, tv en directo, dvr, gestor de solicitudes, deshabilitar, restablecer dos pasos, two-factor, 2fa, sso, oidc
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

## Control parental {#parental-controls}

Además del límite de clasificación, el **Control parental** de un usuario (ábrelo en **Administración → Usuarios**; cada perfil tiene el suyo, que configura el administrador o el titular de la cuenta en **Ajustes → Perfiles**) incluye:

- **Etiquetas bloqueadas**: los títulos con cualquiera de estas etiquetas se ocultan en todas partes (exploración, búsqueda, Inicio, su propia página) y nunca se reproducen. Las etiquetas de una serie o un álbum cuentan para sus temporadas, episodios y canciones.
- **Etiquetas permitidas**: en cuanto añades alguna, el usuario solo ve los títulos con al menos una de ellas (o cuya serie o álbum la tenga). Las colecciones y listas de reproducción se mantienen y muestran solo lo permitido.
- **Horario de visualización**: los días y las horas en que se puede empezar a reproducir, en la hora del servidor. Fuera de cualquier franja horaria el usuario puede iniciar sesión y navegar, pero todo lo que intente reproducir se rechaza con *No se permite ver contenido a esta hora*, y lo que ya se esté reproduciendo se detiene como mucho un minuto después de que termine la franja. Sin franjas horarias, a cualquier hora. Una franja que pasa de medianoche son dos franjas (por ejemplo, de 18:00 a 24:00 y luego de 00:00 a 01:00 del día siguiente).

Las etiquetas son los géneros que aparecen en los títulos (Terror, Animación, Familia…), sin distinguir mayúsculas. Las etiquetas bloqueadas tienen prioridad sobre las permitidas. Los administradores nunca tienen estos límites.

## Perfiles {#profiles}

Los titulares de las cuentas añaden los perfiles ellos mismos (**Ajustes → Perfiles**). En **Administración → Usuarios**, los perfiles aparecen bajo su titular. **Ajustes del perfil** configura:

- **Perfiles por cuenta** (6 por defecto) y si se permiten perfiles o no;
- **Límite de clasificación predeterminado para perfiles infantiles** si los nuevos perfiles infantiles ocultan los títulos sin clasificar y si **omiten la música explícita** (activado por defecto: las canciones marcadas como explícitas se ocultan y nunca suenan; cada perfil tiene su propio interruptor **Omitir música explícita**);
- **Los perfiles infantiles pueden ver TV en vivo** (los canales no tienen clasificación por edades, así que está desactivado por defecto).

Un perfil nunca obtiene más que su titular: gana el límite de clasificación más estricto, el acceso a bibliotecas es un subconjunto del del titular, y las etiquetas bloqueadas, las permitidas y el horario de visualización del titular se aplican al perfil además de los suyos.

## Perfiles sin contraseña {#passwordless-profiles}

**Administración → Ajustes del servidor → General → Permitir perfiles sin contraseña** permite abrir desde el selector de perfiles las cuentas sin contraseña que no son de administrador, opcionalmente con un PIN. Los administradores siempre necesitan una contraseña.
