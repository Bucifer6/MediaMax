---
title: Comprendre le HDR et le Dolby Vision
summary: Ce que signifient HDR10, HDR10+, HLG et Dolby Vision, et ce qui se passe lorsque votre écran ne les prend pas en charge.
section: watching
audience: everyone
keywords: hdr, hdr10, hdr10+, hlg, dolby vision, dv, sdr, tone mapping, conversion, délavé, terne, gris, couleurs, vert violet, 4k, lg, profil
related: why-transcoding, streaming-quality, audio
order: 5
---

Les vidéos **HDR** (grande plage dynamique) ont des hautes lumières plus éclatantes et des couleurs plus riches que la vidéo ordinaire (**SDR**), mais ne s’affichent correctement que sur un écran qui les prend en charge.

| Badge | Ce que c’est |
|---|---|
| **HDR10** | Le format HDR courant. La plupart des TV, téléphones et écrans HDR le prennent en charge. |
| **HDR10+** | Du HDR10 avec des ajustements scène par scène. Les écrans sans HDR10+ l’affichent en HDR10. |
| **HLG** | Le HDR utilisé par les diffuseurs TV et les appareils photo des téléphones. |
| **Dolby Vision** | Le format HDR de Dolby. La plupart des fichiers Dolby Vision contiennent aussi une version HDR10 pour les autres écrans. |

## Ce qui se passe sur votre écran {#what-happens-on-your-screen}

- **Votre écran prend en charge le format** : la vidéo est lue telle quelle.
- **Votre écran prend en charge le HDR10 mais pas le Dolby Vision** : vous obtenez la version HDR10 contenue dans le fichier, généralement sans aucune conversion.
- **Votre écran est uniquement SDR** : le serveur convertit la vidéo en SDR (« tone mapping ») pour que les couleurs paraissent naturelles plutôt que ternes et grises.

Quelques fichiers Dolby Vision (profil 5, courant dans les téléchargements issus des plateformes de streaming) n’ont pas de version HDR10 et nécessitent toujours une conversion sur les écrans sans Dolby Vision.

## Vérifier ce que votre appareil prend en charge {#checking-what-your-device-supports}

**Paramètres → Lecture → Cet appareil** liste les formats HDR annoncés par votre appareil. Dans le lecteur, appuyez sur <kbd>I</kbd> (ou **Infos** / **Bleu** sur la télécommande, dans les apps TV pour Samsung, LG et Hisense) : la ligne *Plage dynamique* indique le format source et la façon dont il arrive à votre écran.

## TV LG et Dolby Vision {#lg-tvs-and-dolby-vision}

Beaucoup de TV LG à partir de 2018 lisent le Dolby Vision mais ne le signalent pas aux applications. Si votre TV affiche du Dolby Vision dans ses propres applications mais que {{product}} lit du HDR10, réglez **Paramètres → Lecture → Cet appareil → Dolby Vision** sur *Oui*. Si les vidéos Dolby Vision s’affichent mal (vert et violet), réglez-le sur *Non*.

## Les couleurs semblent fausses ? {#colours-look-wrong}

- **Délavées ou grises** : l’écran n’est peut-être pas en mode HDR. Vérifiez les réglages d’image de la TV, ou que le HDR est activé dans les paramètres d’affichage de votre ordinateur.
- **Vert et violet** : un fichier Dolby Vision arrive sur un écran qui ne peut pas l’afficher. Réglez l’option Dolby Vision ci-dessus sur *Non*.
