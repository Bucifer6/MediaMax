---
title: TV-ul live nu pornește
summary: Canale care nu pornesc, se blochează, afișează „Canal indisponibil” sau nu au ghid.
section: troubleshooting
audience: everyone
keywords: tv live, live tv, canal indisponibil, channel unavailable, nu pornește, ecran negru, se blochează, înghețat, iptv, xtream, conexiuni, ghid lipsă, nicio informație, epg, tuner, reîncearcă prin hls, retry as hls
related: live-tv, admin-live-tv, admin-tv-guide
order: 8
---

## Pentru toată lumea {#for-everyone}

- **„Canal indisponibil”**: canalul poate fi oprit sau furnizorul poate avea probleme. Încearcă alt canal; dacă niciunul nu merge, anunță-l pe administrator.
- **Reîncearcă prin HLS**: dacă un canal nu pornește, mesajul de eroare oferă **Reîncearcă prin HLS**, care îi cere serverului să reîmpacheteze fluxul. Asta rezolvă des canalele care se blochează sau afișează o imagine neagră în browser.
- **Se blochează după o vreme**: de obicei e de vină conexiunea cu furnizorul. Încearcă din nou peste câteva momente.
- **Prea mulți oameni se uită**: furnizorii IPTV și tunerele permit un număr limitat de fluxuri simultane. Dacă se uită și alții, un canal nou poate să nu pornească până nu se oprește cineva. Multiview folosește câte o conexiune pentru fiecare casetă.
- **Nicio informație de ghid**: canalul nu e încă potrivit cu un ghid. Administratorul poate rezolva asta.

## Pentru administratori {#for-admins}

1. **Testează sursa.** **Administrare → Surse TV live**: editează sursa și apasă **Testează** (Xtream afișează starea contului și data expirării). Conturile expirate sunt cauza cea mai frecventă.
2. **Verifică limitele de conexiuni.** Setează pe sursă numărul maxim de conexiuni al furnizorului, ca {{product}} să te avertizeze înainte de a-l depăși.
3. **Reîmprospătează acum** pe sursă, dacă s-au schimbat canalele.
4. **Citește jurnalul.** **Administrare → Activitate și jurnale → Jurnalul serverului** arată eroarea furnizorului (de exemplu HTTP 403 sau 509).
5. **Ghid lipsă**: **Administrare → Ghid TV → Potrivirea ghidului**, filtrează după *Nepotrivite* sau *Ghid lipsă*. **Administrare → Canale** marchează canalele cu insigna *Ghid lipsă*.
6. **Tunere în Docker**: descoperirea HDHomeRun și SAT>IP necesită rețeaua gazdei (host networking); altfel, adaugă tunerul după adresa lui.
