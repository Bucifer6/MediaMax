---
title: Lasă alte calculatoare să ajute
summary: Instalează Vibe Worker pe alt PC cu Windows, aprobă-l și lasă-l să convertească filme pentru serverul tău.
section: admin
audience: admin
keywords: vibe worker, alte calculatoare, alt pc, al doilea calculator, ajutor, worker, aprobă, cod, cerere, pauză, baterie, folosit, pictogramă, ceas, serviciu în fundal, actualizare, memorie, elimină, cere din nou, server lent, conversie, transcodare
related: admin-transcoding, buffering, admin-updates, admin-security
order: 6.5
---

Când un dispozitiv nu poate reda un film așa cum este, {{product}} îl convertește. E multă muncă pentru un server mic. Poate face asta în locul lui alt PC cu Windows din casă, cu sau fără placă video. Instalezi acolo un program mic, **Vibe Worker**, și aprobi PC-ul o singură dată. De atunci ajută singur.

PC-ul citește fiecare film prin rețeaua de acasă și nu păstrează nicio copie. Nu are nevoie de foldere partajate.

## De ce ai nevoie {#needs}

- Un PC cu Windows 10 sau 11 (64 de biți), în aceeași rețea de acasă ca serverul. Un cablu de rețea e mai bun decât Wi-Fi: 100 Mbit/s duc cam trei filme Full HD simultan.
- Nu PC-ul pe care rulează serverul. Acela convertește deja filme.
- Pentru Linux, Mac sau Docker există o comandă: vezi [Alte calculatoare](help:admin-transcoding#other-computers).

## Instalează Vibe Worker {#install}

1. Pe celălalt PC, deschide {{product}} într-un browser, conectează-te ca administrator și mergi la **Administrare → Setări server → Transcodare → Alte calculatoare**.
2. La **Adaugă alt calculator**, apasă butonul de descărcare și deschide fișierul. Programul de instalare este în engleză.
3. Windows te poate avertiza că editorul este necunoscut. Apasă **Mai multe informații**, apoi **Rulare oricum**. Unde este activat *Smart App Control*, Windows poate refuza complet programul: atunci acel PC nu poate ajuta.
4. Alege cum să ruleze (vezi [mai jos](help:admin-other-computers#background)). Dacă nu ești sigur, lasă ce este deja bifat.
5. La sfârșit se deschide pagina Vibe Worker. Dă-i PC-ului un nume și apasă **Să începem**.

Programul de instalare refuză un folder pe care l-ar putea modifica alte persoane care folosesc PC-ul și îți spune care este sigur. Cel mai simplu e să lași folderul pe care îl propune.

## Conectează și aprobă {#approve}

1. Pagina îți găsește singură serverul. Apasă **Conectează**. Apare un cod de șase cifre.
2. Deschide {{product}} într-un browser sau în cea mai nouă aplicație de telefon și mergi la **Administrare → Prezentare generală**. Acolo scrie că PC-ul vrea să ajute, cu un cod.
3. **Compară cele două coduri.** Apasă **Aprobă** doar dacă sunt la fel. Dacă nu sunt sau dacă nimeni din casă nu a făcut asta chiar acum, apasă **Refuză**.
4. PC-ul își testează hardware-ul. Durează cam un minut. Apoi ajută.

O cerere e valabilă 10 minute. După aceea, apasă **Cere din nou** pe PC și aprobă-l încă o dată.

Când **Calculatoarele noi pot cere să se alăture** este dezactivat, niciun PC nou nu poate cere. Cele pe care le-ai aprobat ajută în continuare.

## Dacă serverul nu este găsit {#not-found}

- Serverul este pornit și cele două calculatoare sunt în aceeași rețea? Un Wi-Fi pentru oaspeți este o rețea separată.
- Rulează un VPN pe unul dintre ele? Oprește-l și apasă **Caută din nou**.
- Serverul rulează pe Windows? Atunci rețeaua lui trebuie setată ca *Privată* în setările Windows.
- Serverul rulează în Docker? Atunci adesea nu este găsit singur. Apasă **Scrie adresa** și scrie-o pe cea pe care o folosești acasă în browser, de exemplu `192.168.1.20:8484`. Dacă pagina întreabă apoi despre două adrese, apasă **Continuă**: cu Docker e normal. Dacă mai târziu serverul primește altă adresă, scrie-o și pe PC.
- Un reverse proxy trimite totul mai departe la server? Scrie adresa serverului însuși, nu pe cea a proxyului. Dacă proxyul este într-un container chiar pe PC-ul serverului, alte calculatoare pot fi refuzate totuși: adaugă-l la **Administrare → Rețea și HTTPS** ca proxy de încredere (vezi [Rețea și HTTPS](help:admin-network)).

## Când ajută {#use}

La **Alte calculatoare**, fiecare PC are opțiunea **Folosește-l**:

| **Folosește-l** | Ce înseamnă |
|---|---|
| **Automat** | PC-ul primește un film ori de câte ori el îl convertește cel mai bine. Un PC pe care tocmai l-ai aprobat începe așa, în afară de cazul în care pentru el era ales dinainte **Doar când serverul e ocupat**. |
| **Doar când serverul e ocupat** | Primește un film doar când nimeni altcineva nu îl convertește lejer. |
| **Niciodată** | Nu primește filme. |

În modul Avansat contează și lista ta. Dispozitivele unui PC aprobat se adaugă singure la sfârșitul acelei liste, iar tu le poți muta. TV-ul live și alte câteva filme sunt convertite mereu pe server.

**Pune în pauză** lasă PC-ul să se odihnească până când cineva apasă **Continuă**. Poți face asta la **Alte calculatoare**, iar oricine se află la PC o poate face acolo. Filmele pe care le convertește continuă în altă parte sau se termină acolo.

PC-ul se abține și singur:

- **Cât timp îl folosește cineva**, dacă vrei asta: activează **Convertește doar când nimeni nu folosește acest calculator** pe pagina lui. Folosit înseamnă: o tastă sau mouse-ul în ultimele 5 minute, un program pe tot ecranul sau alte programe care țin procesorul ocupat. Fără această opțiune ajută în continuare, dar programele lui au întâietate.
- **În timpul unui joc sau al altui program pe tot ecranul** primește un film doar când nimeni altcineva nu îl convertește lejer. Dacă opțiunea de mai sus e activată, atunci nu preia filme noi.
- **Pe baterie**, un laptop nu preia filme noi. Bagă-l în priză, și pentru testul hardware-ului.
- **În repaus** nu poate ajuta. Cât timp convertește un film rămâne treaz. Ca să fie mereu pregătit, alege un timp mai lung în setările de alimentare din Windows.

## Ce înseamnă fiecare stare {#states}

| La **Alte calculatoare** | Ce înseamnă |
|---|---|
| *Garage PC vrea să ajute la convertirea filmelor* | Te așteaptă pe tine. Compară codurile, apoi apasă **Aprobă** sau **Refuză**. |
| *Aprobat, dar nu s-a conectat încă.* | Ar trebui să se conecteze într-un minut. Dacă nu, uită-te la pagina de pe acel PC. |
| *Își testează hardware-ul pentru prima dată.* | Așteaptă cam un minut. |
| *Pregătit* | Ajută când e nevoie. |
| *Convertește 2 filme* | Lucrează. |
| *În pauză* | Cineva a apăsat **Pune în pauză**. Apasă **Continuă** când poate ajuta din nou. |
| *Pe baterie* | Bagă-l în priză. |
| *Așteaptă, fiindcă cineva folosește acel calculator* | Cineva a folosit acolo o tastă sau mouse-ul, rulează un program pe tot ecranul sau alte programe țin procesorul ocupat. Continuă singur, cel târziu la vreo 5 minute după ce s-a terminat. Dacă așteaptă în continuare deși nu e nimeni acolo, deschide **Vibe Worker** din meniul Start pe acel PC: poate că pictograma lui e închisă. |
| *În repaus, ultima conexiune: 21:40* | A intrat în repaus sau a fost oprit. Revine singur când este pornit. |
| *Nu răspunde, ultima conexiune: 21:40* | Este oprit, tocmai instalează o actualizare (durează un minut sau două) sau i s-a întrerupt rețeaua: revine singur când s-a terminat. Ca aplicație lângă ceas nu răspunde nici cât timp nu ești conectat acolo. Dacă cineva a apăsat *Exit* la pictograma lui, deschide **Vibe Worker** din meniul Start pe acel PC. |
| *Ajută doar când ceilalți sunt ocupați: legătura cu el s-a pierdut de trei ori într-o oră.* | Conexiunea lui nu e stabilă. Adesea ajută un cablu de rețea. Primește din nou filme ca înainte după ce a rezistat o oră. |
| *Ajută doar când ceilalți sunt ocupați: acolo rulează un program pe tot ecranul.* | Se termină odată cu programul. |
| *Acest calculator apare de două ori în listă.* | Înainte era asociat printr-o comandă, iar acum are Vibe Worker. Apasă **Elimină** la intrarea mai veche și oprește comanda pe acel PC. |
| *Actualizează mai întâi acest server.* | PC-ul nu poate obține versiunea serverului tău, fiindcă GitHub oferă doar una mai nouă. Actualizează serverul, apoi PC-ul îl poate urma. |
| *Actualizarea la Vibe 1.0.70 nu a reușit. Apasă Actualizează ca să încerci din nou.* | Între timp ajută în continuare. Dacă nu apeși **Actualizează**, încearcă din nou singur peste o zi. |

Pe PC, pagina Vibe Worker mai poate spune și asta:

| Pe PC | Ce ai de făcut |
|---|---|
| *Un administrator a eliminat acest calculator.* | Apasă **Cere din nou** dacă trebuie să ajute iar și aprobă-l. |
| *Vibe a fost configurat din nou sau alt calculator se dă drept el.* | Ai configurat serverul de la zero, fără copie de rezervă? Atunci apasă **Cere din nou** și aprobă PC-ul. Dacă nu, nu apăsa: află mai întâi ce calculator răspunde acolo. |
| *Vibe nu mai recunoaște acest calculator.* | Probabil că serverul a fost restaurat dintr-o copie de rezervă făcută înainte să aprobi acest PC. Apasă **Cere din nou** și aprobă-l. |
| *Alt calculator folosește aceeași asociere. A fost copiat acest disc?* | Două PC-uri spun că sunt unul și același, de obicei fiindcă discul unuia a fost copiat pe celălalt. Apasă **Asociază din nou acest calculator** pe PC-ul care spune asta și aprobă-l. |

## În fundal sau lângă ceas {#background}

Programul de instalare întreabă cum să ruleze Vibe Worker. Poți schimba asta mai târziu pe pagina lui, la **Setări**.

- **Ca serviciu în fundal: ajută de la pornirea Windows**. Nu trebuie să se conecteze nimeni. Este alegerea bună pentru cele mai multe PC-uri.
- **Ca aplicație lângă ceas: ajută doar cât timp ești conectat**. Alege asta dacă placa video funcționează doar așa. Pagina îți spune când e cazul.

Dacă un administrator schimbă asta cât timp persoana care l-a configurat nu este conectată, deocamdată totul rămâne cum este: pagina spune că celălalt mod așteaptă până când acea persoană se conectează și permite asta. Dacă nu se știe cine este acea persoană, rulează din nou programul de instalare Vibe Worker și alege acolo.

În ambele cazuri apare o pictogramă lângă ceas. Windows o poate ascunde în spatele săgeții mici de acolo. Dă dublu clic pe ea ca să deschizi pagina sau clic dreapta ca să-i deschizi meniul. Meniul este în engleză: cu *Pause*, Vibe Worker nu mai ajută deocamdată, iar cu *Go on* ajută din nou. Dacă pictograma nu apare, deschide **Vibe Worker** din meniul Start.

Oricine se află la PC poate vedea pagina și poate apăsa **Pune în pauză**. Persoana care l-a configurat poate schimba și restul, deschizându-l din meniul Start. La fel și un administrator al acestui PC: dă clic dreapta pe pictogramă și alege *Change settings…*. Dacă programul de instalare a cerut parola altui cont, persoana care l-a configurat este cea care era conectată la Windows.

## Actualizări {#updates}

Vibe Worker ține pasul cu serverul tău. După ce serverul e actualizat, fiecare PC descarcă aceeași versiune de pe GitHub și o instalează când nu convertește niciun film. Windows nu întreabă nimic.

- Pe un server instalat cu programul de instalare pentru Windows, opțiunea pentru asta este **Instalează automat actualizările**, pe pagina **Administrare → Actualizări**. Acolo trebuie să fie activată și **Caută automat versiuni noi**.
- Pe orice alt server este **Actualizează automat celelalte calculatoare**, la **Alte calculatoare**.
- Când una dintre ele e dezactivată, apasă **Actualizează** lângă PC.

Pe un PC foarte lent, pictograma poate lipsi după o actualizare până când cineva se conectează din nou. Dacă deschizi **Vibe Worker** din meniul Start, revine imediat.

## Câtă memorie folosește {#memory}

| Ce face PC-ul | Memorie |
|---|---|
| Așteaptă filme | cam 100 MB |
| Fiecare film Full HD | cam 0,4 GB |
| Un film 4K HDR | 0,9 GB cu 4 nuclee de procesor, între 1,1 și 1,3 GB cu 8 |

Un PC care are puțină memorie liberă nu primește niciun film pentru care nu ajunge.

## Când se schimbă ceva {#changes}

- **Alt nume, alt test:** apasă **Redenumește** sau **Testează din nou hardware-ul** la **Alte calculatoare**.
- **O placă video nouă** este testată singură. În modul Avansat primește o intrare a ei în lista ta, iar pe cea a plăcii vechi o poți elimina. Dacă nu funcționează în fundal, rulează din nou programul de instalare Vibe Worker: el află cum o lasă Windows să lucreze.
- **PC-ul ajuta deja printr-o comandă:** folosește una sau alta, niciodată pe amândouă. Vibe Worker primește o intrare a lui la sfârșitul listei tale. Ce ai setat manual la intrarea veche nu este preluat. Ca să revii la comandă, apasă **Elimină** la intrarea nouă și schimb-o pe cea veche din **Niciodată** în **Automat**.
- **Serverul are altă adresă:** PC-ul îl caută singur. Cu un server în Docker, apasă **Scrie adresa** pe PC.
- **Serverul a fost configurat de la zero, fără copia lui de rezervă:** apasă **Cere din nou** pe fiecare PC și aprobă-l o dată. Cu copia de rezervă nu ai nimic de făcut.
- **Două servere din aceeași copie de rezervă:** lasă să ruleze doar unul. PC-urile nu le pot deosebi.
- **Alt server:** apasă **Schimbă serverul** pe PC. Dacă pagina spune apoi că serverul vechi nu a putut fi anunțat, apasă acolo **Elimină**.
- **PC-ul nu mai trebuie să ajute:** dezinstalează Vibe Worker din setările Windows. Dacă îi ștergi și setările, dispare din listă. Dacă e încă acolo, apasă **Elimină**.

## Cât de sigur este? {#safe}

- **Compară codurile de fiecare dată.** Un calculator pe care îl aprobi poate citi filmele pe care le convertește și decide cum arată imaginea lor. Nu primește conturi, nici setări, nici biblioteca.
- **Un calculator care doar se dă drept serverul tău** ar putea aproba chiar el PC-ul și i-ar putea folosi puterea de calcul. De la serverul tău adevărat nu primește nimic. De aceea, la final, uită-te la **Alte calculatoare**. Dacă PC-ul nu e în listă, apasă **Nu este acolo**.
- **Cineva care poate devia traficul din rețeaua ta de acasă** s-ar putea pune la mijloc. Doar un server deschis cu `https://` împiedică asta (vezi [Rețea și HTTPS](help:admin-network)).

Când ceri ajutor, fișierul din **Administrare → Activitate și jurnale → Descarcă diagnosticul** poate conține nume de filme, de spectatori și ale calculatoarelor tale. Verifică-l înainte să îl trimiți.
