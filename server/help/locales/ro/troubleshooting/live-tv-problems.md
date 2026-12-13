---
title: TV-ul live nu pornește
summary: Canale care nu pornesc, se blochează, afișează „Canal indisponibil”, „Toate tunerele sunt ocupate” sau „Fără semnal” ori nu au ghid.
section: troubleshooting
audience: everyone
keywords: tv live, live tv, canal indisponibil, channel unavailable, nu pornește, ecran negru, se blochează, înghețat, iptv, xtream, conexiuni, ghid lipsă, nicio informație, epg, tuner, reîncearcă prin hls, retry as hls, tunere ocupate, toate tunerele, fără semnal, server ocupat, conversie, decodează tv live pe acest dispozitiv, hdhomerun
related: live-tv, admin-live-tv, admin-tv-guide
order: 8
---

## Pentru toată lumea {#for-everyone}

- **„Canal indisponibil”**: canalul poate fi oprit sau furnizorul poate avea probleme. Încearcă alt canal; dacă niciunul nu merge, anunță-l pe administrator.
- **„Toate tunerele sunt ocupate”**: fiecare tuner e folosit de o înregistrare, de altcineva care se uită sau de altă aplicație. Oprește alt canal sau o înregistrare, apoi încearcă din nou. Dacă alt tuner are același canal, {{product}} îl folosește singur.
- **„Canalul nu are semnal acum”**: tunerul nu poate recepționa canalul în acest moment (semnal slab, vreme rea, antena sau un canal codat). Încearcă alt canal; dacă niciunul nu are semnal, anunță-l pe administrator.
- **„Serverul convertește deja alte fluxuri”**: serverul convertește deja câte fluxuri poate. Încearcă din nou puțin mai târziu sau activează **Decodează TV live pe acest dispozitiv** (mai jos), ca acest dispozitiv să nu mai aibă nevoie de conversie.
- **Reîncearcă prin HLS**: dacă un canal nu pornește, mesajul de eroare oferă **Reîncearcă prin HLS**, care îi cere serverului să reîmpacheteze fluxul. Asta rezolvă des canalele care se blochează sau afișează o imagine neagră în browser.
- **Se blochează după o vreme**: de obicei e de vină conexiunea cu furnizorul. Încearcă din nou peste câteva momente.
- **Prea mulți oameni se uită**: furnizorii IPTV și tunerele permit un număr limitat de fluxuri simultane. Dacă se uită și alții, un canal nou poate să nu pornească până nu se oprește cineva. Multiview folosește câte o conexiune pentru fiecare casetă.
- **Nicio informație de ghid**: canalul nu e încă potrivit cu un ghid. Administratorul poate rezolva asta.

### Decodează TV live pe acest dispozitiv {#decode-on-device}

**Setări → Redare → Acest dispozitiv → Decodează TV live pe acest dispozitiv** (într-un browser apare în modul TV) redă canalele tunerului așa cum le trimite, ca serverul să nu mai fie nevoit să le convertească: canalele pornesc mai repede, iar serverului îi rămâne loc pentru alții. E activată implicit în aplicațiile pentru Android și Fire TV și dezactivată pe iPhone, iPad, Apple TV și în browserele televizoarelor Samsung, LG și Hisense, ale căror playere de multe ori nu pot afișa imaginea tunerului așa cum vine. În browserele de pe Fire TV și Android TV pornește activată.

- **Dezactiveaz-o** dacă un canal nu pornește, sacadează sau imaginea are dungi (linii fine pe imaginile în mișcare). Serverul convertește atunci canalele tunerului pentru acest dispozitiv.
- **Activeaz-o** dacă imaginea canalelor e bună, dar pornesc greu, sau dacă vezi des *Serverul convertește deja alte fluxuri*.

Canalele de pe internet (IPTV) nu se schimbă.

## Pentru administratori {#for-admins}

1. **Testează sursa.** **Administrare → Surse TV live**: editează sursa și apasă **Testează** (Xtream afișează starea contului și data expirării). Conturile expirate sunt cauza cea mai frecventă.
2. **Verifică limitele de conexiuni.** Setează pe sursă numărul maxim de conexiuni al furnizorului, ca {{product}} să te avertizeze înainte de a-l depăși. Limita unui HDHomeRun e numărul lui de tunere, citit de pe dispozitiv la fiecare reîmprospătare.
3. **Reîmprospătează acum** pe sursă, dacă s-au schimbat canalele.
4. **Citește jurnalul.** **Administrare → Activitate și jurnale → Jurnalul serverului** arată eroarea furnizorului (de exemplu HTTP 403 sau 509). Un canal care nu pornește lasă un avertisment cu canalul, persoana, dispozitivul și motivul. Când un HDHomeRun refuză un canal pentru că toate tunerele lui sunt ocupate, jurnalul arată și pe ce e acordat fiecare tuner și către ce adresă trimite fluxul, ca să deosebești o înregistrare sau altă aplicație de cineva care se uită.
5. **Fără semnal**: un canal fără semnal pe un HDHomeRun e încercat pe celelalte tunere care îl au. Dacă nu are semnal nicăieri, verifică antena sau cablul și caută din nou canalele în aplicația HDHomeRun; canalele codate nu pot fi redate.
6. **Ghid lipsă**: **Administrare → Ghid TV → Potrivirea ghidului**, filtrează după *Nepotrivite* sau *Ghid lipsă*. **Administrare → Canale** marchează canalele cu insigna *Ghid lipsă*.
7. **Tunere în Docker**: descoperirea HDHomeRun și SAT>IP necesită rețeaua gazdei (host networking); altfel, adaugă tunerul după adresa lui.
