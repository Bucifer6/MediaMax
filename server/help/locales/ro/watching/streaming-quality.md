---
title: Calitatea redării, Automat și consumul de date
summary: Cum funcționează calitatea Automat, cum alegi o calitate fixă și cum consumi mai puține date mobile.
section: watching
audience: everyone
keywords: calitate, quality, automat, auto, rată de biți, bitrate, rezoluție, 4k, 1080p, 720p, date, date mobile, consum de date, lățime de bandă, bandwidth, original, redare directă, direct play, calitate redusă
related: buffering, why-transcoding, playing-videos
order: 2
---

## Automat {#auto-the-default}

Conturile noi încep cu *Original*. Alege **Automat** în meniul de calitate al playerului sau setează-o ca implicită în **Setări → Redare → Calitatea redării**.

Cu **Automat**, playerul îți măsoară conexiunea când pornește un video și continuă să măsoare cât timp te uiți:

- Dacă fișierul original încape în conexiunea ta și dispozitivul tău îl poate reda, se redă așa cum este (**Redare directă**), la calitate maximă.
- Dacă nu, se redă în locul lui o copie echivalentă a titlului care se potrivește (vezi [Altă copie a titlului](help:why-transcoding#another-copy)). Dacă nu există una, serverul convertește videoclipul la o calitate potrivită.
- Când conexiunea se înrăutățește, calitatea scade repede ca videoclipul să nu se oprească. Un mesaj te anunță, de exemplu *„Calitatea a fost redusă la 720p din cauza vitezei conexiunii”*. Când serverul este cel lent, mesajul spune asta (vezi [O imagine mai mică](help:buffering#smaller-picture)).
- Când conexiunea se îmbunătățește, calitatea crește din nou, câte un pas, și revine la fișierul original când acesta încape din nou.

## Alegerea unei calități fixe {#choosing-a-fixed-quality}

- **Pentru un singur video**: deschide meniul de calitate din player și alege un nivel, de exemplu *Original* sau *1080p · 8 Mbps*.
- **Ca setare implicită**: **Setări → Redare → Calitatea redării**.

O alegere fixă oprește Automat. *Original* înseamnă fără conversie, chiar și pe o conexiune lentă: cel mai bun fișier al titlului, așa cum este, sau, când dispozitivul tău nu îl poate reda, o copie echivalentă. Serverul convertește videoclipul doar când nu merge niciuna dintre ele.

| Calitate | Date pe oră (aproximativ) |
|---|---|
| 4K · 40 Mbps | 18 GB |
| 1080p · 8 Mbps | 3.6 GB |
| 720p · 4 Mbps | 1.8 GB |
| 480p · 1.5 Mbps | 0.7 GB |
| 360p · 720 kbps | 0.3 GB |

## Economisirea datelor mobile {#saving-mobile-data}

Alege **720p · 3 Mbps** sau mai puțin ca setare implicită pe telefon sau descarcă titluri pe Wi-Fi ca să le vezi mai târziu (vezi [Descărcări și vizionare offline](help:downloads)).

## De ce nu e la calitate maximă? {#why-isn-t-it-in-full-quality}

Administratorul poate să fi setat o limită pentru redările din afara rețelei de acasă sau contul tău poate să nu aibă voie să folosească conversia. Apasă <kbd>I</kbd> în player: rândul *Calitate* arată nivelul curent și lățimea de bandă măsurată.

Și serverul poate fi motivul. Când nu a putut converti un film la fel de repede cum se redă, următoarele de același fel pot începe cu o imagine mai mică, iar rândul *De ce* spune asta, de exemplu *"Începe la 720p: serverul nu a ținut pasul la 1080p"*. Cu Automat, playerul alege singur rezoluția. Vezi [O imagine mai mică](help:buffering#smaller-picture).
