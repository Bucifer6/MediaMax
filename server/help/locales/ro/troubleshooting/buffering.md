---
title: Buffering și redare lentă
summary: Ce poți încerca atunci când videoclipurile se opresc să se încarce, pornesc greu sau arată neclar.
section: troubleshooting
audience: everyone
keywords: buffering, încărcare, se încarcă, se învârte, lent, sacadat, se oprește, pauze, lag, neclar, calitate slabă, wifi, lățime de bandă, bandwidth, eroare de redare, playback error
related: streaming-quality, why-transcoding, remote-connection
order: 2
---

## Soluții rapide {#quick-fixes}

1. **Folosește calitatea Automat.** În meniul de calitate al playerului alege **Automat** sau setează-o ca implicită în **Setări → Redare → Calitatea redării**. *Original* trimite fișierul întreg chiar și pe o conexiune lentă.
2. **Verifică-ți conexiunea.** Wi-Fi-ul departe de router este cea mai frecventă cauză. Încearcă un cablu, apropie-te sau testează pe alt dispozitiv.
3. **Pune pauză o clipă.** Dacă lași câteva secunde să se încarce, poți trece de o porțiune mai grea.
4. **Alege o calitate mai mică** pentru acest video, de exemplu *720p · 4 Mbps*.

## Găsește cauza cu Statistici detaliate {#find-the-cause-with-stats-for-nerds}

Apasă <kbd>I</kbd> în player:

| Rând | La ce să te uiți |
|---|---|
| **Rețea** | Viteza conexiunii tale, măsurată. |
| **Rată de biți** | De cât are nevoie videoclipul. Dacă e mai mare decât *Rețea*, va face buffering. |
| **Buffer** | Secundele încărcate în avans. Aproape de 0 înseamnă că urmează să se oprească. |
| **Cadre pierdute** | Un procent mare înseamnă că dispozitivul tău, nu rețeaua, nu face față. Încearcă o calitate mai mică sau altă aplicație ori alt browser. |
| **Redare** / **De ce** | O transcodare poate face buffering când serverul e ocupat. Vezi [De ce se transcodează?](help:why-transcoding). |

## Se întâmplă doar când nu sunt acasă {#it-only-happens-away-from-home}

Viteza de upload a serverului îi limitează pe toți cei care se uită din afară. Alege o calitate mai mică sau întreabă-l pe administrator de o limită de rată de biți la distanță potrivită conexiunii.

## Se întâmplă tuturor {#it-happens-to-everyone}

Dacă mai multe persoane au buffering în același timp, serverul poate fi supraîncărcat de transcodări. Spune-i administratorului; poate verifica sesiunile active în **Administrare → Prezentare generală**.

## O clipă de așteptare după un salt {#after-a-skip}

Când serverul convertește videoclipul, ce a convertit deja rămâne pregătit cât timp te uiți. De obicei, un salt înapoi se redă imediat, la fel și unul de până la vreo 3 minute înainte. Mai departe de atât, serverul trebuie să pornească din locul nou: durează cam 2 secunde sau mai mult, și mai mult când convertește și pentru alții.

## „Discul pentru transcodare este plin” {#segment-disk-full}

Administratori: **Administrare → Prezentare generală** arată asta la un film când discul pentru video convertit nu mai are loc. Filmul păstrează ce este deja convertit, se oprește să se încarce și continuă singur imediat ce este loc. Dacă durează prea mult, playerul poate afișa o eroare: redă filmul din nou.

- Este discul pe care se află folderul de transcodare: `/transcode` în Docker, `transcodes` în folderul de date în rest sau folderul setat cu `VIBE_TRANSCODE_DIR`.
- În Docker, folderul acesta este adesea un disc mic în memorie. Dă-i mai mult loc cu `size=` de la `tmpfs` în `docker-compose.yml` sau pune-l pe un disc adevărat.
- Un film convertit are nevoie de loc până când este închis, și pentru partea deja văzută: cam 4 GB pentru o oră la 8 Mbps. Închide filmele la care nu se uită nimeni sau alege o calitate mai mică.

## „Eroare de redare” {#playback-error}

Alege **Încearcă o calitate mai mică** în mesajul de eroare, care îi cere serverului să convertească videoclipul. Dacă tot nu merge, spune-i administratorului despre titlu (vezi [Cum îi spui administratorului despre o problemă](help:problem-with-a-title)).
