---
title: Buffering și redare lentă
summary: Ce poți încerca atunci când videoclipurile se opresc să se încarce, pornesc greu sau arată neclar.
section: troubleshooting
audience: everyone
keywords: buffering, încărcare, se încarcă, se învârte, lent, sacadat, se oprește, pauze, lag, neclar, calitate slabă, wifi, lățime de bandă, bandwidth, eroare de redare, playback error, imagine mai mică, rezoluție mai mică, server lent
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

Când computerul care convertește un film nu mai este disponibil, unele filme se opresc o dată pentru un moment și pornesc din nou din același loc.

## Când serverul nu ține pasul: o setare mai rapidă {#faster-setting}

Când serverul nu poate converti un film la fel de repede cum se redă, încearcă singur să rezolve problema:

1. **Celelalte filme fac loc.** Conversia filmelor care au deja un avans mare ia o scurtă pauză, ca serverul să aibă mai mult timp pentru filmul care tocmai pornește sau care e pe cale să se oprească. Filmele acelea se redau mai departe din ce este gata, iar conversia lor stă pe loc cel mult 20 de secunde pe minut pentru fiecare spectator care are nevoie de acest timp.
2. **O setare mai rapidă.** Dacă procesorul face conversia, filmul continuă cu o setare mai rapidă. Imaginea rămâne aproape la fel. Dacă un film nu poate schimba setarea în timpul redării, următorul de același fel începe cu setarea mai rapidă.
3. **Alt calculator.** Când [alte calculatoare](help:admin-transcoding#other-computers) îți ajută serverul, un film care merge tot prea încet continuă pe unul care îl convertește mai repede sau revine pe server de pe unul prea lent. Filmele care nu pot schimba calculatorul fără oprire rămân unde sunt. Poate face asta orice PC cu Windows din casă: vezi [Lasă alte calculatoare să ajute](help:admin-other-computers).
4. **O imagine mai mică**, dar numai dacă nimic altceva nu ajută: vezi [O imagine mai mică](help:buffering#smaller-picture).

Administratori: la o setare mai rapidă, **Administrare → Prezentare generală** arată la film *"Se folosește o setare mai rapidă: serverul nu a ținut pasul"*. Nu trebuie să faci nimic, dar [transcodarea hardware](help:admin-transcoding) scutește procesorul de munca aceasta.

## O imagine mai mică {#smaller-picture}

Când nici asta nu ajunge, serverul micșorează imaginea: de exemplu 720p în loc de 1080p, apoi 480p dacă este nevoie, dar niciodată sub 360p.

- **În Chrome, Edge și browsere asemănătoare**, cu *Original* sau cu o calitate aleasă de tine, asta se poate întâmpla în mijlocul filmului. Imaginea rămâne apoi mai mică până la sfârșitul filmului.
- **În alte browsere, în orice browser de pe iPhone sau iPad, pe televizoare și în aplicațiile de telefon și TV**, filmul își păstrează rezoluția, iar următorul de același fel începe la una mai mică.
- **Cu Automat**, playerul alege singur rezoluția, pe orice dispozitiv. În browser și în aplicațiile TV pentru Samsung, LG și Hisense așteaptă o clipă când urmează o setare mai rapidă. Dacă nimic nu face serverul mai rapid, coboară un pas și îți spune: *"Calitatea a fost redusă la 720p deoarece serverul convertește prea încet"*. Urcă din nou după ce serverul a arătat că are putere din plin, iar asta durează câteva minute. Aplicațiile de telefon și celelalte aplicații TV nu deosebesc un server lent de o conexiune lentă, așa că acolo rezoluția se poate schimba mai devreme. Următorul film de același fel începe de obicei cu ce poate duce serverul, indiferent de aplicație.

Filmele de același fel încep apoi la o rezoluție pe care serverul o poate duce, iar rândul **De ce** din Statistici detaliate îți spune asta: *"Începe la 720p: serverul nu a ținut pasul la 1080p"*. Vezi asta în browser și în aplicațiile TV pentru Samsung, LG și Hisense; celelalte aplicații nu o arată. Când un film arată că serverul are putere din plin, cele de după el încep din nou la o rezoluție mai mare.

Filmele care vin de la un furnizor IPTV sunt o excepție: dacă unul merge greu, imaginea nu se schimbă, nici la filmul acela, nici la următoarele. Poate că furnizorul este cel lent, iar atunci o imagine mai mică nu ar ajuta.

Administratori: iată ce înseamnă notele din **Administrare → Prezentare generală**. Rândul *Începe la* apare doar în Prezentarea generală din aplicația web, nu și în cea din aplicația de telefon.

| Notă | Ce înseamnă |
|---|---|
| *"Se folosește o setare mai rapidă: Garage PC nu a ținut pasul"* | Computerul din notă era prea lent pentru acest film cu setarea obișnuită. Filmul continuă cu una mai rapidă, chiar dacă acum este convertit în altă parte. Imaginea rămâne aproape la fel. |
| *"Imagine micșorată la 720p: serverul nu a putut converti la 1080p în ritmul redării"* | Filmul continuă cu o imagine mai mică. |
| *"Imagine micșorată la 720p: Garage PC nu a putut converti la 1080p în ritmul redării"* | Computerul care convertește acest film era prea lent și niciun altul nu s-ar descurca mai bine. Filmul continuă acolo cu o imagine mai mică. |
| *"Începe la 720p: serverul nu a ținut pasul la 1080p"* | Un film anterior a fost prea greu pentru server la 1080p, așa că acesta a început la o rezoluție mai mică. |
| *"Începe la 720p: Garage PC nu a ținut pasul la 1080p"* | Un film anterior a fost prea greu pentru acel computer la 1080p, așa că acesta a început acolo la o rezoluție mai mică. |
| *"Fișierul se citește mai încet decât se redă: verifică discul sau partajarea de rețea"* | Fișierul filmului vine prea încet. O imagine mai mică nu ar ajuta, așa că rezoluția rămâne aceeași. Verifică discul, partajarea de rețea sau spațiul din cloud pe care se află. |
| *"4K HDR este prea mult pentru procesorul acestui server: activează accelerarea hardware"* | Procesorul este prea lent pentru filmul acesta, iar serverul nu mai are ce să schimbe. E nevoie de o placă video, în acest server sau în alt calculator care ajută. |
| *"Mutat de pe Garage PC: era prea lent pentru acest film"* | Alt computer convertea acest film, dar computerul sau conexiunea lui mergea prea încet. Filmul continuă acolo unde este convertit mai repede. |
| *"Mutat de pe acest server: era prea lent pentru acest film"* | Acest server era prea lent pentru film, care continuă pe alt computer, care îl convertește mai repede. |
| *"Mutat de pe Garage PC: momentan nu primește filme"* | Computerul care convertea acest film nu primește niciunul momentan, de exemplu pentru că este în pauză. Filmul continuă pe alt computer sau pe acest server. |

Ce ajută:

- [Transcodarea hardware](help:admin-transcoding): o placă video convertește mult mai repede decât procesorul.
- Mai puține conversii în același timp.
- O copie 1080p lângă un film 4K: multe dispozitive o pot reda așa cum este, iar atunci nu mai e nimic de convertit (vezi [Altă copie a titlului](help:why-transcoding#another-copy)).

## O clipă de așteptare după un salt {#after-a-skip}

Când serverul convertește videoclipul, ce a convertit deja rămâne pregătit cât timp te uiți. De obicei, un salt înapoi se redă imediat, la fel și unul de până la vreo 3 minute înainte. Mai departe de atât, serverul trebuie să pornească din locul nou: durează cam 2 secunde sau mai mult, și mai mult când convertește și pentru alții.

## „Discul pentru transcodare este plin” {#segment-disk-full}

Administratori: **Administrare → Prezentare generală** arată asta la un film când discul pentru video convertit nu mai are loc. Filmul păstrează ce este deja convertit, se oprește să se încarce și continuă singur imediat ce este loc. Dacă durează prea mult, playerul poate afișa o eroare: redă filmul din nou.

- Este discul pe care se află folderul de transcodare: `/transcode` în Docker, `transcodes` în folderul de date în rest sau folderul setat cu `VIBE_TRANSCODE_DIR`.
- În Docker, folderul acesta este adesea un disc mic în memorie. Dă-i mai mult loc cu `size=` de la `tmpfs` în `docker-compose.yml` sau pune-l pe un disc adevărat.
- Un film convertit are nevoie de loc până când este închis, și pentru partea deja văzută: cam 4 GB pentru o oră la 8 Mbps. Închide filmele la care nu se uită nimeni sau alege o calitate mai mică.

## „Eroare de redare” {#playback-error}

Alege **Încearcă o calitate mai mică** în mesajul de eroare, care îi cere serverului să convertească videoclipul. Dacă tot nu merge, spune-i administratorului despre titlu (vezi [Cum îi spui administratorului despre o problemă](help:problem-with-a-title)).
