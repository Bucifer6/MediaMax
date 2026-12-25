---
title: HDR și Dolby Vision pe înțeles
summary: Ce înseamnă HDR10, HDR10+, HLG și Dolby Vision și ce se întâmplă când ecranul tău nu le suportă.
section: watching
audience: everyone
keywords: hdr, hdr10, hdr10+, hlg, dolby vision, dv, sdr, tone mapping, decolorat, spălăcit, washed out, culori, colours, verde mov, green purple, 4k, lg, profil, profile
related: why-transcoding, streaming-quality, audio
order: 5
---

Videoclipurile **HDR** (high dynamic range, gamă dinamică extinsă) au zone luminoase mai strălucitoare și culori mai bogate decât videoclipurile obișnuite (**SDR**), dar arată bine doar pe un ecran care le suportă.

| Insignă | Ce este |
|---|---|
| **HDR10** | Formatul HDR obișnuit. Majoritatea televizoarelor, telefoanelor și monitoarelor HDR îl suportă. |
| **HDR10+** | HDR10 cu ajustări scenă cu scenă. Ecranele fără HDR10+ îl afișează ca HDR10. |
| **HLG** | HDR folosit de televiziuni și de camerele telefoanelor. |
| **Dolby Vision** | Formatul HDR al Dolby. Majoritatea fișierelor Dolby Vision conțin și o versiune HDR10 pentru alte ecrane. |

## Ce se întâmplă pe ecranul tău {#what-happens-on-your-screen}

- **Ecranul tău suportă formatul**: videoclipul se redă așa cum este.
- **Ecranul tău suportă HDR10, dar nu Dolby Vision**: primești versiunea HDR10 din fișier, de obicei fără nicio conversie.
- **Ecranul tău este doar SDR**: serverul convertește videoclipul în SDR („tone mapping”), astfel încât culorile să arate naturale, nu șterse și cenușii.

Câteva fișiere Dolby Vision (profilul 5, frecvent în descărcările de pe platformele de streaming) nu au versiune HDR10 și au mereu nevoie de conversie pe ecranele fără Dolby Vision.

## Verificarea a ceea ce suportă dispozitivul tău {#checking-what-your-device-supports}

**Setări → Redare → Acest dispozitiv** listează formatele HDR raportate de dispozitivul tău. În player, apasă <kbd>I</kbd> (sau **Info** / **Albastru** pe telecomandă, în aplicațiile TV pentru Samsung, LG și Hisense): linia *Gamă dinamică* arată formatul sursei și cum ajunge acesta pe ecranul tău.

## Televizoarele LG și Dolby Vision {#lg-tvs-and-dolby-vision}

Multe televizoare LG din 2018 încoace redau Dolby Vision, dar nu le spun asta aplicațiilor. Dacă televizorul tău afișează Dolby Vision în propriile aplicații, dar {{product}} redă HDR10, setează **Setări → Redare → Acest dispozitiv → Dolby Vision** pe *Da*. Dacă videoclipurile Dolby Vision arată greșit (verde și mov), setează-l pe *Nu*.

## Culorile arată greșit? {#colours-look-wrong}

- **Spălăcite sau cenușii**: ecranul poate să nu fie în modul HDR. Verifică setările de imagine ale televizorului sau dacă HDR e activat în setările de afișare ale calculatorului.
- **Verde și mov**: un fișier Dolby Vision ajunge pe un ecran care nu îl poate afișa. Setează opțiunea Dolby Vision de mai sus pe *Nu*.
