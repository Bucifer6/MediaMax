---
title: Ce e nou în {{product}} {{version}}
version: 1.0.69
---

**Vibe Worker: un al doilea PC ajută la filme · 1.0.69**

- **Filmele se opresc ca să se încarce, fiindcă PC-ul sau NAS-ul pe care rulează Vibe este prea lent? Acum poate ajuta alt PC din casă.** Când un dispozitiv nu poate reda un film așa cum este, Vibe îl convertește, iar asta e multă muncă. Cu noul program **Vibe Worker**, o poate face în locul lui un PC cu Windows 10 sau 11, cu sau fără placă video. Nu păstrează nicio copie a filmelor tale.
- **Nu ai un al doilea PC?** Atunci nu trebuie să faci nimic. Serverul tău răspunde acum PC-urilor din casă care îl caută.
- **Cum adaugi un PC.** Pe acel PC, deschide Vibe într-un browser ca administrator și mergi la **Administrare → Setări server → Transcodare → Alte calculatoare**. La **Adaugă alt calculator**, descarcă Vibe Worker și instalează-l. Dacă Windows te avertizează că editorul este necunoscut, apasă **Mai multe informații**, apoi **Rulare oricum**. Pe pagina care se deschide, apasă **Să începem**, apoi **Conectează**: apare un cod. Apasă **Aprobă** la **Administrare → Prezentare generală** dacă acolo este același cod. Serverul nu este găsit, cum se întâmplă adesea cu Docker? Apasă **Scrie adresa**. Articolul de ajutor *Lasă alte calculatoare să ajute* descrie fiecare pas.
- **Nu te încurcă.** Ce faci tu pe acel PC are întâietate. Dacă vrei, ajută doar când nimeni nu folosește PC-ul. Pe baterie nu preia filme noi, iar **Pune în pauză** îl lasă să se odihnească.
- **Se actualizează odată cu serverul tău,** imediat ce nu mai convertește niciun film. Dacă actualizările automate sunt dezactivate, apasă **Actualizează** lângă PC.
- **Serverul tău este un PC cu Windows?** Programul de instalare adaugă o regulă de firewall, ca să îl poată găsi alte PC-uri din casă. Te și avertizează când alte persoane ar putea modifica folderul în care este instalat Vibe și îți indică unul mai sigur.
- **Aplicația de telefon 1.0.56** arată când un PC vrea să ajute. Îl poți aproba acolo și tot acolo poți adăuga și actualiza PC-uri.
- **Bine de știut.** Unde este activat *Smart App Control*, Windows poate refuza Vibe Worker. Un PC în repaus nu poate ajuta. Dacă un PC se deconectează în timp ce convertește un film, filmul se poate opri pentru o clipă, iar pe iPhone, iPad sau Apple TV până la 30 de secunde. Într-o aplicație Jellyfin, se poate încheia cu o eroare. Un PC ajută deja printr-o comandă? Merge ca înainte, dar nu le folosi niciodată pe amândouă pe același PC.
- **Ce nu am putut încerca.** Serverul și Vibe Worker au rulat mereu pe același calculator, fără placă video, niciodată pe două PC-uri adevărate, și nu am încercat niciun film pe un telefon sau un televizor adevărat. Nu am încercat nici laptopuri pe baterie, nici PC-uri care intră în repaus sau repornesc în timpul unei actualizări, nici prima actualizare adevărată. Dacă ceva nu merge bine, pune **Folosește-l** pe *Niciodată* pentru acel PC sau dezinstalează Vibe Worker: atunci serverul tău convertește singur filmele. Și te rugăm să ne spui.

**Mai puțină memorie după autentificare · 1.0.68**

- **Vibe nu mai păstrează memorie ocupată după autentificări.** E vorba de serverele pe Linux și în Docker. Fiecare parolă sau PIN verificat putea lăsa ceva memorie ocupată până la repornirea serverului, cu timpul până la aproximativ 1 GB. Acum nu mai rămâne aproape nimic.
- **O parolă nouă sau un PIN nou contează imediat.** Este refuzat și un dispozitiv care tocmai se autentifică cu datele vechi.
- **Nu trebuie să faci nimic.** Parolele, PIN-urile și dispozitivele conectate rămân așa cum sunt, iar autentificarea e la fel de rapidă ca înainte.

**Filmele merg la calculatorul cu cea mai mare rezervă · 1.0.67**

- **Este vorba de casele în care mai multe calculatoare convertesc filme.** Cu un singur server și fără ajutoare, filmele se convertesc ca înainte.
- **Vibe știe cât de rapid este fiecare calculator.** Vibe testează fiecare calculator care ajută, cu plăcile lui video și cu procesorul, și la fel rețeaua până la el. Apoi învață din filme. Un film nou merge la calculatorul care îl convertește cel mai bine, iar la unul prea lent pentru el doar când niciunul nu este destul de rapid.
- **Un film care merge prea încet se mută, dacă poate.** Când un calculator rămâne în urmă, unul mai rapid continuă filmul. Nu orice film poate schimba calculatorul la mijloc, de exemplu multe dintre cele cu sunet surround sau în HEVC: un astfel de film rămâne unde este.
- **Merge și în modul De bază.** Deschide **Administrare → Setări server → Transcodare** și caută **Alte calculatoare** (înainte se numea *Workeri la distanță*). La **Folosește-l**, alege când să ajute fiecare calculator: *Automat*, *Doar când serverul e ocupat* sau *Niciodată*. În modul De bază, un calculator nu primește filme până când nu alegi.
- **În modul Avansat hotărăște lista ta, ca înainte.** Dacă vrei să aleagă Vibe, pune **Echilibrarea încărcării** pe *Automat*.
- **Pune în pauză** lasă un calculator să se odihnească, de exemplu cât timp cineva se joacă pe el. Nu primește filme noi până când apeși **Continuă**.
- **Transcodări simultane maxime** numără acum doar ce convertește chiar serverul. Când a ajuns la limita aceasta, alte calculatoare pot prelua în continuare filme.
- **Actualizează și celelalte calculatoare.** Cele cu o versiune mai veche ajută în continuare, dar Vibe nu poate testa cât de rapide sunt și nu le poți pune în pauză.
- **Aplicația de telefon 1.0.55** arată aceleași lucruri: ce face fiecare calculator, *Folosește-l* și *Pune în pauză*.
- **Ce nu am putut încerca.** Am testat cu trei programe pe un singur calculator Linux și cu o rețea pe care am încetinit-o noi, nu cu plăci video adevărate sau cu două PC-uri adevărate. Dacă filmele pe care le convertește unul dintre calculatoarele tale sacadează, pune acel calculator pe *Niciodată* și spune-ne.

**Subtitrări imediat după un salt · 1.0.66**

- **Sari mult înainte, iar subtitrările apar în câteva secunde.** E vorba de subtitrările din interiorul unui film mare pe care Vibe nu l-a citit încă până la capăt. După ce un astfel de film rula de ceva vreme, Vibe căuta replici noi numai o dată la 10 secunde, așa că după un salt puteau trece 20 de secunde sau mai mult. Acum le caută imediat ce te oprești din sărit: pe televizoarele Samsung, LG și Hisense și în browser. În testele noastre, prima subtitrare a apărut la 2 până la 7 secunde după salt, în loc de 9 până la 24.
- **Aplicația de telefon 1.0.54** face la fel, pe telefoane și pe Android TV, Fire TV și Apple TV. Acolo apar în câteva secunde și subtitrările pe care le pornești la mijlocul filmului.
- **Ce nu am putut încerca.** Am testat în Chrome, configurat ca un televizor Samsung, nu pe un televizor sau un telefon adevărat.

**Subtitrări care apar imediat · 1.0.65**

- **Subtitrările din interiorul unui film nu mai apar abia după câteva minute.** Vibe le reținea adesea până citea tot filmul, iar cu un fișier mare de pe un NAS asta durează. Acum fiecare replică apare imediat ce a fost citită: pe televizoarele Samsung, LG și Hisense, în browser și în aplicațiile pentru telefon și TV.
- **Și când reiei un film.** Când continui un film de la mijloc, Vibe citește mai întâi următoarele 20 de minute de acolo, nu tot ce este înainte. În testul nostru, cu un film a cărui citire durează 45 de secunde, prima subtitrare a apărut după 3 secunde în loc de 47.
- **Și când sari mult înainte sau pornești subtitrările la mijlocul filmului,** pe aceste televizoare și în browser. În aplicația pentru telefon și pe Android TV, Fire TV și Apple TV, asta poate dura în continuare.
- **Ce rămâne ca înainte.** Chromecast, Roku, DLNA, aplicațiile Jellyfin și playerul propriu al Vibe pe Android încarcă subtitrarea dintr-o bucată, așa că acolo apare tot abia după ce filmul a fost citit. Filmele de la un furnizor IPTV se citesc numai de la început.
- **Ce nu am putut încerca.** Am testat în Chrome, configurat ca un televizor Samsung, nu pe un televizor adevărat.

**Filme care merg mai departe și când se întrerupe conexiunea · 1.0.64**

- **Un film continuă când un worker se deconectează.** Când se întrerupe conexiunea cu alt computer care convertește pentru Vibe, computerul acela mai convertește până la două minute, iar filmul se redă din ce este gata. Dacă nu revine, îi ia locul următorul computer din lista ta. Pentru asta e nevoie de versiunea nouă de ambele părți: actualizează întâi serverul, apoi workerii.
- **Unele filme se opresc o dată, pentru o clipă.** Nu orice film poate schimba computerul la mijloc, de exemplu multe dintre cele cu sunet surround sau în HEVC. Un astfel de film pornește din nou singur, din același loc, cu același sunet și aceleași subtitrări. Pe iPhone, iPad sau Apple TV, asta poate dura până la 30 de secunde. Pe Android, playerul propriu al Vibe arată în schimb ecranul de eroare: alege *Redă cu playerul standard* ca să continui. Într-o aplicație Jellyfin, filmul se poate încheia cu o eroare.
- **O placă video care dă greș nu mai strică filmele următoare.** Vibe o pune deoparte, continuă cu celelalte plăci ale tale sau cu procesorul și o testează din nou singur, până când funcționează. **Administrare → Setări server → Transcodare** spune care placă este și de când.
- **Placa potrivită pe un PC cu două.** Pe Windows, o placă NVIDIA aflată lângă altă placă video este acum recunoscută și poate fi folosită. Dacă Vibe convertește deja cu cealaltă placă, deschide **Administrare → Setări server → Transcodare** și, la **Detectare hardware**, apasă **Folosește acesta** pe placa NVIDIA, apoi **Salvează modificările**. Vibe observă singur plăcile noi și driverele noi, la pornire și la fiecare 6 ore.
- **Până la 12 filme în același timp pe plăcile NVIDIA**, în loc de 8, numărate pe tot PC-ul.
- **O rețea lentă nu mai este luată drept un computer lent.** Când un film ajunge încet la un worker, Vibe nu mai trece degeaba la o setare mai rapidă.
- **Când sari în film pe o conexiune lentă.** În browser, după două salturi rapide, imaginea putea rămâne pe loc. Acum filmul continuă după câteva secunde.
- **Adăugarea unui worker** cere un administrator conectat la contul lui. Un script nu o mai poate face cu o cheie API. Workerii pe care i-ai adăugat deja merg ca înainte.
- **Instalarea pe Windows.** Când Vibe nu este instalat în Program Files, acum doar administratorii îi mai pot modifica folderul, și în modul aplicație în bara de sistem. Pe un disc fără permisiuni, cum este exFAT, acest lucru nu este posibil: acolo aplicația din bara de sistem nu se mai actualizează singură, iar la **Actualizează acum** Windows cere permisiunea pe PC. Ca să schimbi asta, dezinstalează Vibe (păstrează-ți datele) și instalează-l din nou în Program Files. Iar când folderul tău de date este un disc întreg sau întregul folder de utilizator al cuiva, cum ar fi `C:\Users\Anna`, dezinstalarea nu îl șterge niciodată.
- **Ce nu am putut încerca.** Am făcut testele cu filme create special pentru asta, în Chrome și pe computere cu Linux și Windows fără placă video. Așadar, nimic din ce ține de plăcile video nu a fost încercat pe una adevărată. Nu am încercat nici pe iPhone-uri, televizoare sau dispozitive Roku, nici în aplicațiile Jellyfin.
- **Aplicația de telefon 1.0.53** arată, pe pagina ei de transcodare, ce placă video este pusă deoparte.

**Subtitrări și sunet care corespund fișierului · 1.0.63**

- **Un film sau un episod pe care l-ai modificat se redă cu pistele pe care le are acum.** Când un program scotea subtitrări dintr-un fișier sau când înlocuiai fișierul, Vibe oferea în continuare subtitrările vechi până la următoarea scanare, iar acestea nu se încărcau. Acum Vibe observă modificarea când apeși **Redă** și recitește mai întâi fișierul. Sunetul sau subtitrarea pe care ai ales-o este regăsită. Dacă nu mai există, decid setările tale de limbă.
- **Un film care încă se copia când l-a scanat Vibe** se poate reda imediat ce copierea s-a terminat, fără altă scanare.
- **Unele lucruri așteaptă în continuare următoarea scanare:** DLNA și Play To, precum și melodiile și videoclipurile pe care le-ai modificat. Ca să o faci acum, apasă **Scanează** lângă bibliotecă în **Administrare → Biblioteci**.
- **Reluarea unei descărcări sau a unei redări directe funcționează cu toate fișierele.** La aproximativ 1 din 2.000 de fișiere se începea din nou de la zero.

**Filmele și serialele șterse dispar imediat din bibliotecă · 1.0.62**

- **Ce ștergi în Radarr sau Sonarr se vede imediat în Vibe.** Când ștergeai un film în Radarr sau un serial în Sonarr, Vibe putea da eroare la primirea mesajului, iar titlul rămânea până la următoarea scanare completă. Acum Vibe verifică imediat folderul acelui titlu și îl elimină dacă fișierele lui nu mai există. Dacă ai păstrat fișierele, titlul rămâne.
- **Titlurile șterse care încă apar** dispar la următoarea scanare completă, care rulează la fiecare 6 ore dacă nu ai schimbat intervalul. Ca să o faci acum, apasă **Scanează** lângă bibliotecă în **Administrare → Biblioteci**.

**Remedieri de securitate · 1.0.61**

- **Remedieri în urma unei verificări complete a codului Vibe.** Îți recomandăm să actualizezi. Iată ce ai putea observa.
- **Subtitrări, versuri și descrieri de cărți de lângă fișierele tale.** Vibe le citește doar din folderele pe care le servește. Un fișier care este de fapt o legătură către datele Vibe sau către fișiere de sistem este ignorat.
- **Conectarea.** Cererile de conectare au o limită de mărime. În aplicațiile Subsonic, parolele greșite trimise de la o adresă nu te mai blochează peste tot. O aprobare Quick Connect care nu a fost încă folosită se încheie când îți schimbi parola.
- **TV live.** Un flux direct respectă programul de vizionare și limita de fluxuri și se oprește când se încheie programul. Adresa ghidului dintr-o listă de canale trebuie să fie o adresă web, iar listele de peste 256 MB și ghidurile de peste 2 GB sunt refuzate.
- **Descoperă** arată un titlu ca disponibil doar dacă îl poți deschide. Profilurile pentru copii care nu au voie să ceară nimic nu mai au Descoperă.
- **Redarea pe dispozitivele tale.** Doar cel care se uită și administratorii văd ce se redă pe un televizor sau o boxă. Ceilalți văd că este în uz.
- **Aplicația de telefon 1.0.52.** Un link nu mai poate schimba adresa unui server salvat în aplicație. Dacă serverul tău s-a mutat, adaugă tu adresa nouă.

**Automat se oprește mai rar pe un server lent · 1.0.60**

- **Automat știe când serverul e cel lent.** Când serverul convertea un film puțin mai încet decât se redă, Automat dădea vina pe conexiunea ta, arunca ce era deja încărcat și schimba rezoluția iar și iar. Acum așteaptă o clipă când urmează o setare mai rapidă. Dacă nimic nu face serverul mai rapid, coboară un pas și păstrează ce e deja încărcat. În testul nostru, imaginea a stat pe loc 1,3 secunde în primele patru minute, în loc de 11 până la 25. Funcționează în browser și în aplicațiile TV pentru Samsung, LG și Hisense.
- **Mesajul spune de ce.** De exemplu, *"Calitatea a fost redusă la 720p deoarece serverul convertește prea încet"*. Înainte spunea mereu că e de vină conexiunea.
- **Următorul film începe mai des cum trebuie.** Când Automat părăsește o rezoluție pentru că serverul era prea lent, Vibe ține minte, iar următoarele filme de același fel încep cu ce poate duce serverul, și în aplicațiile de telefon și TV. O conexiune lentă nu contează.
- **Revenirea la o rezoluție mai mare durează mai mult.** După un astfel de pas, Automat așteaptă până când serverul a avut putere din plin timp de cinci minute de film. Pe un server care ajunge doar la jumătate din viteza filmului, primul film stă în continuare mult timp pe loc; la următorul, pauzele sunt mult mai scurte.

**Chei API care rămân la locul lor · 1.0.59**

- **O redirecționare nu mai ia cheia cu ea.** Când adresa unui serviciu din setările tale redirecționează către alt server, acel server nu mai primește cheia API a serviciului. Este valabil pentru Radarr, Sonarr, Lidarr, Readarr, Bazarr, Gotify, Anthropic, Gemini, ElevenLabs, OpenSubtitles, Subs.ro, Schedules Direct și IntroDB. O adresă care trece doar de la http la https, cu același nume, merge ca înainte.
- **Eroarea spune unde duce adresa.** Arată serverul către care redirecționează, ca să poți introduce adresa la care răspunde direct serviciul. Dacă vezi eroarea după actualizare, e posibil ca acel server să fi primit cheia înainte: creează una nouă în serviciul respectiv.
- **Pluginul exemplu pentru Jellyfin, Emby și Plex.** Aceeași remediere este în versiunea 1.0.1 a pluginului Other media servers. Nu face parte din această actualizare: dacă ai instalat pluginul, instalează versiunea nouă din codul sursă Vibe.

**Filme care merg mai departe și când serverul e ocupat · 1.0.58**

- **Filmele își fac loc unul altuia.** Când un film pornește, sare la alt moment sau e pe cale să se oprească, celelalte conversii care au deja un avans mare iau o scurtă pauză. Filmul care are nevoie de server primește mai mult din puterea lui, iar celelalte se redau mai departe din ce este gata.
- **O setare mai rapidă pentru filmele convertite prea lent.** Când procesorul nu poate converti un film la fel de repede cum se redă, Vibe continuă cu o setare mai rapidă sau începe așa următorul film de același fel. Imaginea rămâne aproape la fel și nu trebuie să activezi nimic.
- **Apoi, o imagine mai mică.** Dacă tot nu ajunge, imaginea se micșorează, dar niciodată sub 360p. În Chrome, Edge și browsere asemănătoare, asta se poate întâmpla în mijlocul filmului, cu Original sau cu o calitate aleasă de tine; în rest, următorul film de același fel începe cu o imagine mai mică. Cu Automat, tot playerul alege rezoluția, adesea înainte să intervină serverul, iar Vibe poate avea nevoie de câteva minute dintr-un film ca să învețe ceva din el.
- **Vibe ține minte ce poate serverul tău.** Următoarele filme de același fel încep cu ce a mers, iar De ce, din Statistici detaliate, îți spune când asta înseamnă o imagine mai mică. Când serverul are putere din plin, ele încep din nou cu o imagine mai mare. O repornire sau o schimbare a setărilor de transcodare șterge totul.
- **Administrare → Prezentare generală spune ce merge greu.** Arată filmul care a primit o setare mai rapidă sau o imagine mai mică, discul sau partajarea de rețea prea lentă și conținutul 4K HDR prea greu pentru procesor.
- **Detectarea hardware-ului nu mai ține serverul în loc.** Filmele se redau mai departe cât timp Vibe caută plăci video, chiar dacă unul dintre programele întrebate nu răspunde.
- **Aplicația de telefon 1.0.51.** Administrare → Prezentare generală arată aceste note în limba ta.

**Filme mai fluide și un radio care nu se mai învârte în loc · 1.0.57**

- **Se redă altă copie, în loc de o conversie.** Când un film are mai multe fișiere, iar dispozitivul tău nu îl poate reda pe cel mai bun așa cum este, Vibe redă acum o copie echivalentă pe care o poate reda: același montaj, cu limba și subtitrările tale și cu un sunet cu la fel de multe canale. Pornește mai repede și serverul nu are aproape nimic de făcut. Pe un ecran 4K, o copie 1080p este considerată suficientă; alege 4K · 40 Mbps în meniul de calitate dacă vrei ca fișierul 4K să fie totuși convertit.
- **Când sari în film, conversia nu mai pornește de la capăt.** Vibe păstrează, cât timp te uiți, părțile din film pe care le-a convertit deja. Dacă te întorci la una dintre ele, se redă imediat, iar conversia continuă cu prima parte care lipsește.
- **Conversiile trec singure peste probleme.** Când alt computer care convertește pentru Vibe se deconectează, un folder din rețea dispare un minut sau două ori discul pentru video convertit este plin, filmul continuă imediat ce se poate. Administrare → Prezentare generală îți spune când discul acela este plin.
- **Conversiile fac pauză și pe Windows.** Când sunt gata cam 3 minute înaintea ta, conversia se oprește o vreme, cum făcea deja pe celelalte sisteme, iar PC-ul se poate odihni. În schimb, un salt de peste vreo 3 minute durează cam 2 secunde sau mai mult, iar placa video și fișierul filmului rămân ocupate cât timp te uiți.
- **Radioul și Fără sfârșit nu se mai învârt în jurul acelorași câteva melodii.** Acum artiștii vin pe rând, așa că auzi mult mai mulți dintre ei. După ce s-a cântat tot ce se potrivește, muzica merge mai departe cu ce ai ascultat cel mai demult. Iar după ce redeschizi playerul, un radio continuă când apeși Redă.
- **Fiecare copie primește subtitrarea ei.** Când un titlu are mai multe fișiere, sarcina „Descarcă subtitrările lipsă” găsește acum subtitrarea potrivită pentru fiecare și nu o mai descarcă din nou pe aceeași.
- **Aplicația de telefon 1.0.50** redă și ea altă copie, în același fel, pe telefoane și pe Android TV și Fire TV. În plus, când sari în film, un Chromecast aflat pe pauză rămâne pe pauză.
- **Deocamdată fără descărcări noi pentru Mac.** De la această versiune, serverul vine pentru Windows, Linux și Docker; 1.0.56 rămâne ultima versiune pentru Mac.

**Meniuri lizibile pe TV · 1.0.56**

- **Liste mari pe televizor.** Pe televizoarele Samsung, LG și Hisense, Gen, An, sortarea și toate celelalte meniuri derulante deschid acum o listă mare în mijlocul ecranului, pornind de la alegerea ta curentă. Înainte, televizorul le desena ca pe o fâșie îngustă într-un colț, cu opțiunile tăiate. OK alege, iar Înapoi închide; merg și telecomanda cu indicator de la LG, și telefonul folosit ca telecomandă.
- **Apăsările rapide ajung unde trebuie.** Ferestrele de dialog apar acum imediat pe televizor. O apăsare imediat după deschidere putea să se deplaseze prin pagina din spate.

**Remedieri pentru aplicațiile de telefon și TV · 1.0.55**

- **Aplicația de telefon 1.0.49: mai puține închideri și blocări.** Aplicațiile de telefon și TV trec la React Native 0.88.2, care remediază mai multe închideri și blocări rare pe iPhone și Android, precum și ultima linie a unui text care dispărea pe Android 15 și versiuni mai noi.
- **Bază Docker mai nouă.** Imaginea Docker este construită pe cea mai recentă actualizare a imaginii de bază Node.js.

**Actualizare a aplicației de telefon · 1.0.54**

- **Aplicația de telefon 1.0.48: componente actualizate.** Navigarea, notificările, stocarea securizată și lucrul cu tastatura din aplicație trec la cele mai noi versiuni. Nu se schimbă nimic în felul în care folosești aplicația, iar serverul funcționează ca înainte.

**Import mai rapid al ghidurilor TV · 1.0.53**

- **Ghidurile TV se încarcă mai repede.** Vibe citește ghidurile XMLTV mari de câteva ori mai repede decât înainte.
- **Diacritice corecte în mai multe ghiduri.** Vibe respectă acum codificarea textului indicată de fișierul ghidului, așa că ghidurile cu codificări mai vechi, precum ISO-8859-1, afișează corect diacriticele. Dacă diacriticele unui ghid arată greșit după această actualizare, fișierul indică o codificare greșită: cere furnizorului să o corecteze.

**Componente actualizate · 1.0.52**

- **Componente mai noi.** Serverul web (Fastify), gestionarea fișierelor încărcate și navigarea între paginile site-ului web (React Router) primesc ultimele remedieri. Nu se schimbă nimic în felul în care folosești Vibe; aplicațiile pentru telefon și TV rămân la fel.

**Mai mult din aplicațiile Jellyfin: aplicații de telefon, muzică și TV live · 1.0.51**

- **Aplicațiile oficiale Jellyfin pentru telefon și site-ul web Jellyfin.** Cu Administrare → Aplicații Jellyfin pornit, Jellyfin pentru Android, Jellyfin Mobile pentru iOS și site-ul web propriu al Jellyfin, la /jellyfin/web, funcționează acum cu Vibe, alături de Android TV și Swiftfin. Vibe descarcă site-ul web prima dată când pornești funcția; Administrare → Aplicații Jellyfin arată progresul și există o cale de a-l instala dintr-un fișier când serverul nu are acces la internet. Ar trebui să meargă și Findroid, Streamyfin și Infuse.
- **Muzică în aplicațiile Jellyfin.** Albume, artiști, melodii, genuri și playlisturi, cu versuri, Instant Mix din radioul Vibe și playlisturi pe care le poți crea și edita. Redările se numără o singură dată și ajung în istoricul tău și în Last.fm sau ListenBrainz exact ca în Vibe. Android Auto funcționează prin Jellyfin pentru Android.
- **TV live în aplicațiile Jellyfin.** Canalele în ordinea ta, cu favorite, ghidul și canale care se redau prin partajarea tunerului din Vibe. Înregistrează o emisiune sau un serial întreg (devine o regulă de înregistrare Vibe) și vizionează-ți înregistrările, grupate pe seriale.
- **Sari peste intro, previzualizări la derulare, căutare și sunet surround.** Aplicațiile Jellyfin primesc butoanele Vibe de sărit peste intro și generic, miniaturi în timpul derulării, căutare după persoane și în TV live, filtre pentru fiecare bibliotecă și trimiterea directă a sunetului surround (passthrough) când un film trebuie convertit.
- **Regulile Vibe se aplică în continuare peste tot.** Accesul la biblioteci, limitele și etichetele controlului parental, programele de vizionare, permisiunile pentru TV live și înregistrare și limitele de fluxuri funcționează la fel în aplicațiile Jellyfin. Noul articol din Centrul de ajutor „Folosește aplicațiile Jellyfin cu Vibe” explică cum se configurează.

**Aplicații Jellyfin, etichete și program pentru controlul parental · 1.0.50**

- **Folosește aplicațiile Jellyfin cu Vibe.** Pornește Administrare → Aplicații Jellyfin (e oprit implicit), iar Jellyfin pentru Android TV și Swiftfin se pot conecta, pot răsfoi și pot reda filmele și serialele tale. Conturile se conectează cu parola lor. Profilurile, și conturile cu autentificare în doi pași sau autentificare unică, folosesc Quick Connect: aprobă codul pe pagina /link din aplicația web Vibe. Limitele controlului parental se aplică la fel ca în Vibe. E o soluție temporară, ca să poți folosi aplicațiile Jellyfin alături de aplicațiile Vibe; aplicațiile oficiale Jellyfin pentru telefon, precum și muzica și TV live în aplicațiile Jellyfin, vin în actualizări ulterioare.
- **Control parental după etichete și program.** În Administrare → Utilizatori, fiecare utilizator și profil poate avea Etichete blocate și Etichete permise, comparate cu genurile: titlurile blocate sunt ascunse și nu se redau niciodată. Un Program de vizionare stabilește zilele și orele în care poate începe redarea. În afara lui se poate răsfoi în continuare, dar nu se redă nimic.
- **Biblioteci de videoclipuri muzicale.** Un tip nou de bibliotecă, Videoclipuri muzicale, grupează videoclipurile după artist. Paginile artiștilor au un rând Videoclipuri muzicale, o melodie își poate deschide videoclipul cu Vezi videoclipul, iar Acasă are Videoclipuri muzicale adăugate recent.
- **Server Vibe pentru Mac.** O descărcare pentru macOS rulează acum serverul pe Mac-uri cu Apple Silicon și Intel, pe lângă Windows și Linux. Folosește FFmpeg din Homebrew.
- **Aplicația mobilă 1.0.47:** arată bibliotecile de videoclipuri muzicale, videoclipurile unui artist și videoclipul unei melodii. Ecranele ei de administrare pot seta etichete blocate și permise și programe de vizionare pentru utilizatori și profiluri.

**Statistici și cine ce a redat · 1.0.49**

- **Vezi melodiile apreciate ale celorlalți.** Fiecare își păstrează propria listă și acum le poate deschide pe ale celorlalți în Playlisturi → Partajate, cu nume ca Melodii apreciate de Ana. Doar aprecierile proprietarului o schimbă.
- **Cine ce a redat în Activitate recentă.** Administratorii văd cine a început să vizioneze sau să asculte ce și pe ce dispozitiv, de exemplu Ana started watching The Bear · S1E1 on iPad. Muzica apare o dată pe persoană la jumătate de oră, ca să nu acopere restul.
- **Săptămâna aceasta.** Administrare → Prezentare generală și Activitate au un rezumat Săptămâna aceasta pe persoană: timp vizionat și ascultat, redări și ce a redat cel mai mult. O dată pe săptămână rezumatul se adaugă și în Activitate recentă.
- **Statistici ca în Plex.** Administrare → Statistici arată redările pe zi, împărțite pe muzică, filme, seriale și TV live, titlurile preferate ale fiecăruia și cele mai redate filme, seriale și artiști.
- **Radarr și Sonarr configurate dintr-un clic.** Administrare → Radarr / Sonarr are Configurează webhook. Descărcările noi rescanează doar dosarul titlului, așa că apar în câteva secunde.
- **Limite pentru jurnale.** vibe.log se rotește la 10 MB, cu 3 copii vechi. Rapoartele vechi de erori sunt șterse de sarcina de curățare, iar jurnalele Docker sunt limitate.
- **Aplicația mobilă 1.0.46:** are o filă Muzică în bara de jos în locul Listei mele, care trece în Mai multe. Arată și în mod doar citire melodiile apreciate ale celorlalți, deschide filmul, serialul sau episodul când îi atingi imaginea în caruselul de pe Acasă și repară bara de jos care dispărea după un film, un serial sau TV live.

**Muzică ce continuă de unde ai rămas · 1.0.48**

- **Aplicația mobilă 1.0.45: redarea curentă se deschide pe tot ecranul.** Pornește o melodie, un album, un playlist sau radioul și redarea curentă apare pe tot ecranul, și pe site. Muzica pornită din mașină sau de la o telecomandă se aude fără să o deschidă.
- **Continuă de unde ai rămas.** Playerul de muzică ține minte pe fiecare dispozitiv coada, melodia și locul unde ai rămas, timp de 30 de zile. Deschide din nou aplicația și apasă Redă ca să continui.
- **Importă playlisturi pe telefon.** Mai mult → Importă playlisturi aduce playlisturi din YouTube, Plex, un link Deezer sau YouTube ori un fișier exportat, direct pe telefon. Spotify și Tidal deschid pagina de import de pe site.

**Pagina principală a muzicii și liste noi Făcute pentru tine · 1.0.47**

- **Aplicația mobilă 1.0.44: biblioteca de muzică se deschide pe pagina principală.** Mai întâi playlisturile tale, apoi radioul: atinge Petrecere, Antrenament, Relaxat sau altă stare și pornește imediat, sau deschide Combină pentru ritm și deceniu. Dedesubt sunt câteva genuri mari, cu Mai multe genuri și Caută un gen pentru cele mai specifice. Pagina separată Radio dispare; butonul Radio din redarea curentă deschide Combină, iar în mașină există un dosar de radio pe stări și genuri.
- **Descărcări pe biblioteci.** Descărcări are un buton pentru fiecare bibliotecă (Muzică, Filme, Seriale…), serialele sunt grupate pe emisiuni, iar playlisturile și albumele descărcate mai demult apar din nou întregi, nu ca melodii separate.
- **Lansări noi înseamnă din nou muzică nouă.** Lista conține acum doar melodii lansate în ultimele 90 de zile, iar Adăugate recent devine un playlist separat cu muzica adăugată pe server săptămâna aceasta. Cardul cu albume se numește acum Lansări noi de cerut.
- **Mixuri pe genuri și topuri în Făcute pentru tine.** În fiecare luni: mixuri Latino, Hip hop și rap, Manele și Românesc, plus câte unul pentru fiecare gen mare din care ai multe melodii. În fiecare vineri: Top 100 SUA, Marea Britanie și România și Top mondial, din melodiile de pe serverul tău, cu o listă cu ce lipsește, ca să le poți cere. Administratorii aleg țările în setările de muzică.

**Un radio mereu proaspăt · 1.0.46**

- **Radioul nu mai repetă aceleași melodii în aceeași ordine.** Melodiile ascultate în ultima săptămână rămân în afara radioului cât timp există altceva de redat, iar radioul alege dintre melodiile cele mai potrivite în loc să aleagă mereu aceeași. Fiecare radio, inclusiv cele pe gen, își păstrează stilul și energia de la început.
- **Aplicația mobilă 1.0.43: un player de muzică mai simplu.** DJ-ul, DJ-ul tău și Automix sunt acum doar pe web. Pe telefon, melodiile trec una în alta în 5 secunde implicit (oprit sau 1–12 secunde la Crossfade), albumele ascultate în ordine curg fără pauze, iar sărirea unei melodii la început contează împotriva ei în radio.
- **Muzica nouă este analizată după fiecare scanare.** Muzica adăugată de orice scanare a bibliotecii este analizată pentru radio și DJ cam un minut mai târziu, iar setările de muzică din administrare arată cât din bibliotecă este analizat.

**Descărcări offline și îmbunătățiri DJ · 1.0.45**

- **Descărcările se redau în modul avion (aplicația mobilă 1.0.42).** Filmele, episoadele și muzica descărcate nu se mai blochează la intro-urile de cinema, la căile iOS mutate după actualizare sau la cererile de rețea din fundal fără internet. Fișierele audio convertite folosesc acum formatul M4A standard cu pornire rapidă, iar activarea modului avion trece imediat în modul offline.
- **Tranziții DJ mai precise.** DJ-ul web oferă transpunere armonică de ±1–2 semitonuri și egalizator pe 3 benzi pentru a elibera mediile la schimbul de bas, reverifică suprapunerile după modificări manuale și aliniază limita mobilă la 6%. Analiza v6 adaugă densități spectrale ponderate după volum, RMS pe ferestre, detecție de swing la șaisprezecimi și secțiuni verificate prin recurență.

**Tranziții DJ · 1.0.44**

- DJ-ul verifică dacă vocile, basul sau ritmurile se suprapun neplăcut în timpul tranziției. Poate muta punctul de mixaj sau trece rapid la piesa următoare. Limita implicită de tempo este de 6%, inclusiv pentru tempo înjumătățit sau dublu.
- Analiza pieselor existente se actualizează în loturi. Actualizează aplicația de pe telefon sau televizor la versiunea 1.0.41 pentru aceleași verificări după mutarea punctului de mixaj.

**Filme și CarPlay · 1.0.43**

- Pe televizoarele Samsung și pe telefon, filmele noi pornesc de la început chiar dacă s-au încărcat deja câteva minute. Reluarea păstrează poziția salvată. Dacă s-a salvat un salt anterior, alege o dată redarea de la început.
- **iOS / Android 1.0.40.** Pe ecranul de redare din CarPlay poți activa redarea aleatorie și poți repeta toate melodiile, una singură sau niciuna. Apasă Mai multe pentru a schimba mixul sau a porni radioul.

**Seturi și tranziții DJ · 1.0.42**

- **iOS / Android 1.0.39.** Din Bibliotecă → DJ-ul tău poți porni seturi precum Format liber și Petrecere rapidă. Atinge un set pentru a schimba tranzițiile sau apasă pe redare pentru mixul propus.
- Modul automat alternează trecerile line și schimbările rapide chiar și cu date ritmice incomplete. Modul energic folosește o trecere scurtă când sincronizarea este incertă. Tăieturile rapide păstrează măsura planificată.

**Descărcări de muzică și CarPlay în versiunea 1.0.41**

- **Aplicația pentru telefon și TV 1.0.38.** Găsești listele tale de redare și pe cele partajate cu tine în Muzică → Liste de redare. Pe telefon poți deschide o listă descărcată pentru a o asculta în ordine sau aleatoriu ori pentru a o șterge integral. Melodiile din alte liste sau albume descărcate rămân pe dispozitiv.
- **Coperți offline.** Aplicația regăsește coperțile după actualizare și le caută pe cele lipsă atunci când descărcările sunt permise. Dacă melodiile unei liste mai vechi apar separat, apasă Descarcă tot în lista originală pentru a le regrupa. Aplicația reutilizează descărcările finalizate.
- **CarPlay.** Pagina principală afișează liste de redare, melodii sugerate și descărcări. În timpul unui mix DJ, opțiunile de apreciere și raportare a unei melodii deteriorate se aplică piesei pe care o auzi în timpul tranziției.

**Muzică și mixuri DJ în 1.0.40**

- **Mai multă varietate în mixuri.** Pe telefon, alege orice melodie ca punct de pornire pentru ca DJ-ul să selecteze din toată biblioteca disponibilă, ținând cont de tempo și tonalitate. Poți începe în continuare cu o piesă preferată sau cu una aleasă de tine.
- **Aplicația pentru telefon și TV 1.0.37.** Aplicația caută din nou fișierele descărcate după o actualizare și poate reda piesa de pe server dacă fișierul local nu se deschide și ești online. Mixarea imediată păstrează tranziția planificată, inclusiv trecerile rapide. Cu ecranul blocat, mixarea se sincronizează și pe baza semnalelor de la player.

**Descărcări AI care se termină pe Windows în 1.0.39**

- **Beat This! și subtitrările automate se descarcă din nou.** Pe calculatoarele cu Windows care au Bitdefender sau Microsoft Defender, descărcarea mediului AI pentru modelul de ritm Beat This! (și a programului whisper pentru subtitrări automate) putea eșua cu „EPERM: operation not permitted”. Antivirusul verifică pentru o clipă fișierele noi imediat ce ajung, iar Vibe renunța în loc să aștepte. Acum așteaptă câteva secunde și termină descărcarea. Dacă ai văzut eroarea, apasă din nou Descarcă acum.

**Componente actualizate în 1.0.38**

- **Componente mai noi.** Biblioteca de streaming a playerului web (hls.js) trece de la 1.5 la 1.7, iar serverul web (Fastify) primește ultimele remedieri. Nu se schimbă nimic în felul în care folosești Vibe; aplicațiile pentru telefon și TV rămân la fel.

**Muzică descărcată care pornește și jurnale mai clare în 1.0.37**

- **Melodiile descărcate pornesc.** O melodie cu coperta inclusă eșua de fiecare dată când serverul o convertea pentru o descărcare, așa că muzica descărcată rămânea cu eroare și nu pornea. iPhone și iPad converteau și melodii fără pierderi (FLAC, WAV, AIFF) pe care le redau ca atare. Acum o melodie convertită păstrează doar sunetul, iar cu aplicația 1.0.36 melodiile fără pierderi se descarcă ca atare.
- **Descărcările țin muzica separat de filme (aplicația 1.0.36).** Ecranul Descărcări are o secțiune **Muzică** și una **Filme și seriale**. Un album sau un playlist salvat cu **Descarcă tot** ocupă un singur rând, cu câte melodii sunt descărcate, iar ștergerea lui îi șterge melodiile, în afară de cele pe care le mai are alt album sau playlist salvat. Melodiile nu mai arată o pictogramă de film sau o calitate video.
- **Jurnale care arată ambele părți ale unei probleme.** Rândurile din jurnalul serverului despre redare numesc dispozitivul cu aplicația și versiunea lui, de exemplu *Living room TV (androidtv 1.0.35)*. **Dispozitive** (Administrare) arată acum versiunea pe care o rulează aplicația, nu pe cea de la conectare. Aplicația 1.0.36 pentru telefon și TV trimite erorile de redare și de descărcare în jurnalul serverului, cu contul, dispozitivul și versiunea aplicației.

**TV live care găsește celălalt tuner în 1.0.36**

- **Un canal pornește de pe celălalt HDHomeRun când primul e plin.** Două HDHomeRun pot da numere diferite aceluiași canal, de exemplu unul pe antenă și unul pe cablu. Vibe trata drept copii doar canalele cu același nume și același număr, așa că atunci când toate tunerele unui dispozitiv erau folosite, îți spunea asta, chiar dacă celălalt dispozitiv avea tunere libere. Acum e folosit și un canal cu același nume de pe celălalt dispozitiv. Când acel dispozitiv are două canale cu acel nume și niciunul nu are același număr, Vibe nu ghicește. Se aplică atunci când **Surse TV live cu aceleași canale** (Setări server) e pe **Rezervă**, valoarea implicită. Înregistrările folosesc aceeași regulă.
- **Jurnalul serverului spune de ce nu a fost încercat alt tuner.** Când toate tunerele sunt folosite și nicio altă sursă nu are canalul, jurnalul dă motivul: niciun canal cu acel nume, două, ascuns, o sursă oprită sau **Separat**.
- **Oprirea Vibe închide canalele pe care le ține acordate.** Un canal rămâne acordat câteva secunde după ce te oprești din privit, ca să revii la el imediat. Când Vibe era oprit în acele secunde, lăsa sistemul de operare să închidă acel canal. Acum Vibe închide singur acele canale înainte să se oprească.

**Redare mai fluentă în versiunea 1.0.35**

- **TV în direct, filme și episoade.** Când playerul actualizează lista de redare, serverul păstrează adresa fiecărui segment video deja inclus. Astfel se reduc riscurile de repetare și de întrerupere pe dispozitivele care verifică aceste adrese.
- **iPhone și iPad.** Dacă imaginea unui film sau episod redat online rămâne blocată timp de 30 de secunde fără să apară o eroare, aplicația încearcă să reia redarea de la ultima poziție. Dacă ai pus pauză, redarea rămâne oprită.
- **Fire TV și Android TV.** Aplicația verifică mai des dacă redarea avansează, pentru a evita reîncărcarea inutilă a canalului la actualizarea listei de redare în direct.

**Verificări de securitate în 1.0.34**

- **Verificări de securitate mai clare pentru copiile de rezervă și listele de redare video.** Scanarea automată de securitate a GitHub a semnalat trei locuri din server. Niciunul nu putea fi folosit abuziv. Restaurarea, descărcarea sau ștergerea unei copii de rezervă folosește doar un fișier din folderul copiilor de rezervă, iar lista de redare a unui video e trimisă mereu ca listă de redare, niciodată ca pagină web. Acum amândouă fac această verificare într-o formă pe care scanarea o recunoaște. Felul în care funcționează nu se schimbă.
- **Navigatorul de foldere dă o eroare clară pentru o cerere neobișnuită.** Al treilea loc e navigatorul de foldere pentru alegerea folderelor unei biblioteci. Doar administratorii îl pot deschide, iar el arată nume de foldere, niciodată fișiere sau conținutul lor. Trebuie să poată ajunge la orice folder de pe server, așa că rămâne cum e. O cerere pentru două foldere deodată primea o eroare de server; acum primește un mesaj clar.

**TV live care împarte un tuner ocupat în 1.0.33**

- **Un canal pe care cineva îl urmărește deja pornește, în loc de o eroare.** Din 1.0.32, fiecare calitate a unui canal folosește propriul tuner (sau propria conexiune la furnizor). Când nu mai era niciunul liber, un televizor de acasă putea spune că toate tunerele sunt ocupate, pentru un canal pe care un telefon departe de casă îl urmărea deja la o calitate mai mică. Un iPhone departe de casă putea spune că serverul e ocupat, deși canalul era deja convertit pentru altcineva. Acum Vibe încearcă mai întâi toate sursele care au canalul. Când niciuna nu mai are un tuner, o conexiune sau un convertor liber, se alătură fluxului canalului care rulează deja la calitatea cea mai apropiată, care poate fi mai mică sau mai mare. Când doar convertoarele sunt ocupate și nu rulează nimic la care să se alăture, un player care poate reda canalul așa cum e transmis îl primește la calitate maximă. Când serverul e atât de ocupat, se poate trece peste **Limita de bitrate la distanță** sau peste bitrate-ul maxim al unei persoane, ca să pornească canalul.
- **Scăderea calității nu se mai termină cu o eroare.** Când aplicația scădea calitatea unui canal după opriri și nu era niciun tuner liber, imaginea devenea o eroare. Acum canalul merge mai departe.
- **Catch-up-ul își păstrează locul.** Scăderea calității unei emisiuni în catch-up o pornea din nou de la început. Catch-up-ul păstrează acum calitatea cu care a pornit.
- **Mai multe canale TV prin internet se potrivesc conexiunii tale.** Un canal al furnizorului pe care Vibe îl reîmpachetează pentru aplicația de telefon sau TV e trimis acum și el la o calitate potrivită conexiunii tale.
- **Un canal convertit se reconectează după o întrerupere.** Când aplicația cere serverului să convertească un canal pe care nu îl poate reda așa cum e transmis, o întrerupere se putea termina cu o eroare. Acum se reconectează, ca la celelalte canale.
- Reconectarea unui canal convertit are nevoie de noua aplicație de telefon și TV. Pentru celelalte reparații e de ajuns noul server.

**TV live care merge și pe date mobile în 1.0.32**

- **TV-ul live se potrivește conexiunii tale.** Departe de casă, TV-ul live era trimis mereu în Full HD (8 Mbps), oricare ar fi fost conexiunea, așa că pe date mobile se bloca după aproximativ un minut. Aplicațiile de telefon și TV măsoară acum conexiunea când pornește un canal, iar Vibe îl trimite în 1080p, 720p, 480p sau 360p, cât încape, ca la filme. Acasă, pe Wi-Fi rapid, nu se schimbă nimic. Dacă imaginea se oprește de câteva ori, aplicația repornește canalul la o calitate mai mică. **Limita de bitrate la distanță** (Setări server) și bitrate-ul maxim al fiecărei persoane se aplică acum și la TV live.
- Măsurarea conexiunii are nevoie de noua aplicație de telefon și TV. Pentru limite e de ajuns noul server.

**Înregistrări care folosesc și al doilea tuner în 1.0.31**

- **Înregistrările folosesc fiecare sursă care are canalul.** Când două HDHomeRun au același canal, sau un HDHomeRun și un furnizor de TV prin internet, o înregistrare e marcată ca în conflict doar când toate sunt ocupate. Ea înregistrează de pe cea care are un tuner liber. Înainte, cu două HDHomeRun de câte 2 tunere, o a treia înregistrare în același timp nu era făcută, deși al doilea dispozitiv stătea liber. O înregistrare care așteaptă să continue își păstrează tunerul. O înregistrare cu prioritate mai mică nu ia niciodată tunerul de care are nevoie una cu prioritate mai mare. Se aplică atunci când **Surse TV live cu aceleași canale** (Setări server) e pe **Rezervă**, valoarea implicită. Cu **Separat**, fiecare înregistrare își folosește propria sursă, ca înainte.
- **Listele mari de canale sunt mai rapide.** Cu două surse de zeci de mii de canale, lista de canale și trecerea pe un tuner de rezervă sunt mult mai rapide.
- **DJ-ul tău nu mai umple memoria serverului.** Fiecare completare a unui set lăsa în memorie o nouă interogare a bazei de date, cât timp rula serverul. Acum e refolosită o singură interogare.
- **Serviciile de informații muzicale știu cine întreabă.** Vibe își dă acum pagina proiectului când cere informații de la MusicBrainz, TheAudioDB, serviciul meteo și Schedules Direct, așa cum MusicBrainz le cere tuturor aplicațiilor. Nu numește niciodată serverul tău sau pe tine.

**Linkuri de server mai sigure, seturi DJ care nu se opresc și Galaxy Fold în 1.0.30**

- **Un link nu-ți mai poate trimite autentificarea la alt server.** Aplicația citește acum adresa unui server la fel ca partea de rețea a telefonului. O adresă cu bară oblică inversă, cu nume de utilizator sau cu spații e refuzată, așa că un link de invitație măsluit nu-ți poate păstra autentificarea salvată în timp ce aplicația vorbește cu un server care doar seamănă cu al tău și nici nu poate ajunge la o adresă de pe internet prin http simplu, ca și cum ar fi în rețeaua ta de acasă.
- **Codurile de asociere pentru TV nu pot fi ghicite.** După 10 coduri de asociere greșite de la un cont în 10 minute, sau 30 de la o adresă, Vibe nu mai acceptă coduri de asociere de la contul sau adresa respectivă până trec cele 10 minute. Nimeni nu poate autentifica în propriul cont un televizor care așteaptă, încercând coduri.
- **Căutările recente sunt păstrate separat pentru fiecare persoană.** Fiecare server, cont și profil de pe telefon sau TV are propria listă, așa că un profil pentru copii nu mai vede căutările unui părinte. Deconectarea de la un server îi șterge listele.
- **Seturile DJ nu se mai opresc.** Un set continuu nu se mai oprește după șase melodii când DJ-ul a trebuit să-și lărgească starea, iar o melodie nu mai e pusă de două ori în coadă la început. Cabina DJ spune acum când DJ-ul a lărgit starea sau tempoul. Dacă pornirea eșuează, setul și filtrele alese rămân, iar motivul apare în partea de sus. Butoanele Oricare pentru epocă și stare se citesc corect, un set pornește la fel din cardul lui și din butonul lui de redare, iar cardurile seturilor încap pe Apple TV și Android TV. Pornirea unui film sau a unui stream pune acum pe pauză și un mix DJ, nu doar playerul de muzică.
- **Radioul îți spune din nou, în limba ta, că nu e destulă muzică** când nimic din biblioteca ta nu se potrivește, în loc de mesajul în engleză al serverului.
- **Setările de administrare din aplicație întreabă înainte să arunce modificările.** Dacă părăsești cu modificări nesalvate o pagină de setări, un utilizator, un profil sau o editare în masă, printr-o filă, cu Înapoi sau cu o glisare, aplicația te întreabă întâi.
- **Mesajele de pe iPhone** apar deasupra tastaturii și deasupra butoanelor Salvează, iar VoiceOver le citește o singură dată, fără să-ți pierzi locul.
- **Galaxy Z Fold 3, 4 și 5:** playerul și panourile știu acum cum e orientat pliul, așa că în Flex Mode imaginea stă deasupra pliului, iar în poziția de carte meniurile rămân de o singură parte. Și meniurile de opțiuni (audio, subtitrări, calitate, sortare) ocolesc linia de pliere. Ecranele Galaxy Z Flip și Razr primesc din nou filme convertite pentru ecranul lor, nu în 4K.
- **Ecrane mai fluide.** Spațiul barei de file rămâne neschimbat când se închide un player deschis peste un serial, așa că ultimul episod nu mai e ascuns. Bara de navigare laterală rămâne cât timp scrii pe un iPad. Înapoi din Setări te duce acolo de unde le-ai deschis. Bara A–Z dintr-o bibliotecă nu mai apare și dispare odată cu mini-playerul, iar cardurile bibliotecilor de pe un rând se aliniază. Potrivire filme duce la capăt un pachet în care un film a fost șters, în loc să se încarce la nesfârșit. Ecranul Activitate din Admin nu mai arată un rând de două ori, iar salvarea unui utilizator pe care altcineva l-a șters nu-l mai creează din nou. Pe un televizor, o melodie tematică sau ecranul ambiental nu mai pornește peste un mix DJ.
- Schimbările au nevoie de noua aplicație de telefon și TV (schimbarea pentru Galaxy Fold are nevoie de noua aplicație Android). Serverul primește limita pentru codurile de asociere și remedierea pentru Potrivire filme.

**TV live care spune de ce, telefoane care îl decodează singure și erori care se pot închide mereu în 1.0.29**

- **TV live spune de ce nu pornește un canal.** Când un HDHomeRun are toate tunerele ocupate sau un canal nu are semnal, playerul o spune. Vibe nu mai confundă refuzul tunerului cu o problemă a plăcii video: înainte încerca placa video, apoi procesorul, apoi software, iar și iar. Când toate tunerele sunt ocupate, Vibe le eliberează pe cele ținute pregătite degeaba și mai încearcă o dată. Un canal fără semnal pe un HDHomeRun e încercat pe următorul. Vibe citește acum câte tunere are un HDHomeRun.
- **Telefoanele și Fire TV redau singure TV-ul live.** Aplicațiile îi spun serverului ce video pot decoda, așa că serverul trimite imaginea tunerului așa cum e și convertește doar ce nu poate reda dispozitivul. **Decodează TV live pe acest dispozitiv** (Setări → Redare → Acest dispozitiv) e activat pe telefoanele Android și pe Fire TV și dezactivat pe iPhone, iPad și Apple TV. Dezactivează-l dacă un canal nu pornește, sacadează sau imaginea are dungi. În browserul unui televizor, același comutator e acolo în modul TV. Pornește dezactivat pe televizoarele Samsung, LG și Hisense, ale căror browsere de multe ori nu pot afișa imaginea tunerului așa cum vine, și activat în browserele de pe Fire TV și Android TV. Casetele din Multiview sunt convertite doar când browserul nu le poate reda imaginea. Browserele de pe calculator primesc acum canalele MPEG-2 ale unui HDHomeRun convertite din prima, în loc de sunet cu imagine neagră.
- **O eroare în aplicație se poate închide mereu.** Ecranul de eroare are Închide și o săgeată înapoi, ușor de citit și în temele deschise, iar butonul Înapoi de pe Android îl închide. Reîncearcă pornește de la zero. Playerul, TV-ul live, multiview, fotografiile și Wrapped au propriul ecran de eroare, cu o cale înapoi, așa că nu mai trebuie să închizi aplicația.
- **DJ-ul de pe telefoane și stick-uri TV sună ca stilul ales.** Lin păstrează tranziții lungi și blânde. Automat amestecă pe aproximativ 8 măsuri, cu schimbări rapide. Energic folosește tranziții scurte și o tăietură rapidă pe beat când două melodii nu se pot sincroniza. Minimal folosește treceri scurte și simple. Schimbările se fac într-un beat, sau într-o măsură la Lin. Ecranul DJ pornește cu Stilul tranziției tău (un set își alege propriul stil), iar Setări → Redare îl arată și cu Automix oprit. Lungimea tranzițiilor urmează stilul și pe web.
- **Your DJ nu mai blochează serverul.** Pe biblioteci mari de muzică, pornirea sau completarea unui set putea ține tot serverul pe loc 3–6 secunde, cât își refăcea indexul de muzică. Indexul se reface acum în fundal, seturile mici sunt căutate direct, iar o modificare la un album sau artist reîncarcă doar melodiile lui.
- **Mai puține avertismente de la serviciile de muzică.** Când MusicBrainz sau TheAudioDB spun că sunt ocupate, Vibe nu le mai întreabă o vreme și scrie asta o singură dată în jurnal, nu pentru fiecare artist. Titlurile acelea sunt întrebate din nou la următoarea rulare, în loc să conteze ca eșuate. Rezumatul Recunoaște muzica spune dacă identificarea e pornită și ce servicii n-au răspuns. Liniile din jurnalul serverului sunt colorate după nivel, așa că o linie de informare care pomenește erori nu mai e roșie.
- **Mai puține conversii pentru filme pe televizoare.** Ecranul de 1280 × 720 al browserului unui televizor nu-l mai împiedică să redea filme 1080p, așa că Vibe le reîmpachetează în loc să le convertească. Linia de pornire a filmului din jurnal numește dispozitivul.
- Decodarea TV live, ecranele de eroare și stilurile DJ au nevoie de noile aplicații de telefon și TV. Restul e în server și în aplicația web.

**O bară de file pe fiecare ecran, seturi DJ și iPhone Duo în 1.0.28**

- **Bara de file rămâne pe fiecare ecran al aplicației de telefon.** Dispărea pe paginile deschise dintr-o filă, precum Mod DJ, Radio, Cereri sau un album, iar mini-playerul rămânea plutind deasupra locului gol lăsat de bară. Acum bara rămâne, mini-playerul stă chiar deasupra ei, iar atingerea unei file te duce înapoi la fila respectivă, în loc să deschidă o a doua copie a ei. Pe tablete, bara de navigare laterală rămâne și ea, în același fel.
- **Modul DJ are seturi gata făcute:** Încălzire, Apogeu, Petrecere acasă, Petrecere retro, Antrenament, Drum lung, Duminică dimineața, Cină cu prietenii, Concentrare, Apus de soare, După miezul nopții și Preferatele tale, plus o Petrecere de Crăciun între 1 decembrie și 6 ianuarie și Revelion. Un set completează configurarea, iar tu poți schimba orice înainte să pornești. Seturile construite pe un singur fel de muzică apar doar când biblioteca ta îl are.
- **Alege muzica după tip, epocă și stare.** Tipurile de muzică precum Electronică, Hip-hop și R&B sau Soul, funk și disco adună genurile din propria ta bibliotecă, așa că o singură atingere alege împreună Deep House, Techno și Drum & Bass. Epocile merg de la anii ’60 până la ultimii trei ani, plus Anii ’80–2000 și Clasice (înainte de 1980). Butoanele de tempo chiar restrâng acum muzica, iar lent și rapid cer și melodii calme, respectiv energice. Când nimic din biblioteca ta nu se potrivește cu o stare sau un tempo, DJ-ul le lărgește și îți spune asta, în loc să se oprească cu o eroare.
- **Cabina DJ** își arată etichetele și numerele în limba ta, întreabă înainte ca butonul Oprește să arunce un mix pe care nu l-ai salvat (sau ți-l salvează) și folosește două coloane pe tablete.
- **Gata pentru iPhone Duo și alte telefoane pliabile.** Aplicația umple ecranul interior. Playerul se împarte de o parte și de alta a pliului când telefonul e pe jumătate deschis, panourile ocolesc linia de pliere, iar grilele își aleg numărul de coloane după lățime. Plierea sau deplierea îți păstrează locul în grile, în caruselul de pe Acasă, în fotografii, în coadă și în versuri. Paginile de album, playlist și podcast pun coperta lângă titlu pe ecranele scunde și late. Un film pornit cu telefonul pliat nu mai rămâne limitat la calitatea ecranului mai mic după ce desfaci telefonul.
- **Acum rulează** se derulează și redă versurile mai lin, inima de lângă fiecare melodie din lista Urmează funcționează cu VoiceOver și TalkBack, butonul Oprește întreabă înainte să golească o coadă lungă, iar bara de derulare, când o tragi, nu se mai încurcă cu derularea paginii. Radioul spune de ce nu a putut porni, în loc să dea mereu vina pe biblioteca ta.
- **Mai ușor de folosit peste tot.** O verificare completă a aplicației a reparat în jur de o sută de probleme. Cardurile bibliotecilor se citesc bine în temele luminoase. Cititoarele de ecran anunță progresul și starea de vizionare de pe postere, ce se difuzează pe fiecare canal și fiecare cifră a PIN-ului. Anularea unei descărcări neterminate, dezasocierea unui televizor, ștergerea unui marcaj și resetarea ordinii canalelor întreabă întâi. Orele urmează setarea ta de 12 sau 24 de ore, iar evaluările, limba ta. Tastatura nu mai acoperă câmpurile de comentariu, de răspuns și din setări. Butonul Înapoi de pe Android funcționează în Setări și Descoperă. Potrivire filme își păstrează butoanele pe ecran, iar un vot care eșuează nu mai pierde cardul. Pe iPhone, mesajele precum „Adăugat în coadă” apar pentru scurt timp deasupra barei de file, în loc de o alertă pe care trebuie s-o închizi.
- **Android:** videoclipurile se pun pe pauză când scoți căștile și lasă loc apelurilor și sunetului din alte aplicații.
- Schimbările au nevoie de noua aplicație de telefon și TV; serverul rămâne la fel, în afară de traduceri.

**Configurare inițială mai sigură și parole salvate mai sigure în 1.0.27**

- **Configurarea unui server nou cere un cod de configurare, dacă nu îl deschizi din rețeaua de acasă.** Deschisă după adresa serverului din rețeaua de acasă, configurarea merge ca înainte. Deschisă altfel (domeniul tău sau de pe internet), pasul contului de administrator cere un cod de configurare de unică folosință. Instalatorul îl afișează la final, iar Vibe îl scrie în jurnal și în `setup-code.txt` din folderul de date. Cinci coduri greșite blochează adresa respectivă 15 minute. Nimeni care ajunge primul la un server nou nu îl mai poate revendica, nici printr-o pagină web care își îndreaptă propriul nume spre serverul tău.
- **O sesiune furată nu mai poate adăuga o parolă, un PIN sau autentificarea în doi pași unui cont care nu are.** Conturile cu autentificare unică (single sign-on) și profilurile de acasă fără parolă trebuie să se fi autentificat pe acel dispozitiv în ultimele 10 minute ca să adauge una (prin single sign-on, pentru un cont single sign-on). Altfel Vibe îți cere să te deconectezi și să te autentifici din nou.
- **Cheile și parolele salvate rămân la adresa pentru care au fost salvate.** Când schimbi adresa pentru Radarr, Sonarr, Bazarr, un serviciu AI, un serviciu de notificări, Home Assistant, single sign-on, o sursă Live TV, panoul de securitate sau un import din Emby, Jellyfin ori Plex, Vibe cere din nou cheia sau parola în loc să o trimită pe cea salvată la noua adresă. O cale nouă pe același server o păstrează.
- **Instalator: vizitatorii prin IPv6 pot fi blocați.** Cu Caddy, Nginx sau fără proxy, instalatorul dă rețelei Vibe IPv6 când serverul îl are și Docker e 27 sau mai nou. Vibe vede atunci adresa IPv6 proprie a fiecărui vizitator, așa că fail2ban și CrowdSec pot bloca unul anume; înainte toți veneau de la aceeași adresă Docker și nu puteau fi blocați. Activarea repornește containerele o dată. `--no-ipv6` păstrează doar IPv4, iar instalatorul revine singur la IPv4 dacă Docker nu poate crea rețeaua.
- Schimbările sunt în server și în instalator; aplicațiile de telefon și TV rămân la fel. Pe un server deja instalat, primul `install.sh --upgrade` (sau prima actualizare automată săptămânală) actualizează instalatorul, iar următorul activează IPv6.

**Autentificări mai sigure, o bibliotecă ce își păstrează istoricul și liste Subsonic complete în 1.0.26**

- **Istoricul rămâne când muți fișierele.** Mutarea sau redenumirea muzicii (cu Picard, beets sau de mână), a cărților audio ori a episoadelor păstrează redările, aprecierile, playlisturile și corecturile de versuri. Un folder legat al cărui share răspunde cu o eroare, sau o scanare doar a unor foldere, nu mai șterge titluri și nu mai împarte un serial în două.
- **Nume de fișiere citite mai bine:** episoadele anime numite „Serial - 01” își primesc numărul, iar un nume ca „Blade.Runner.2049.2017” găsește filmul din 2017. Două biblioteci nu mai pot primi foldere care se suprapun, ceea ce făcea scanările să mute fișiere între ele.
- **Autentificări mai sigure.** Activarea autentificării în doi pași cere parola actuală, ca cineva cu o sesiune furată să nu te poată bloca. Schimbarea **Admin → Rețea** cere un administrator autentificat pe un dispozitiv, nu o cheie API. Un profil pierde permisiunile de cereri pe care le-a pierdut titularul. Autentificările unice (SSO) în așteptare nu mai pot umple memoria serverului.
- **„Transcodări simultane maxime” numără tot:** filme, descărcări convertite, DLNA și Play To, și conversiile Live TV. Înainte, serverul putea rula de câteva ori mai multe conversii decât permitea setarea.
- **Înregistrări:** înregistrarea din nou a unei emisiuni după anulare nu mai suprascrie înregistrarea păstrată, iar o înregistrare care nu pornește nu le mai oprește pe celelalte programate în același timp.
- **Aplicațiile Subsonic văd toată biblioteca:** listele de artiști, foldere, favorite și playlisturi nu se mai opresc la 500. Răsfoirea după an, Redate recent, Cele mai redate și căutarea funcționează acum. Redările din aplicațiile Subsonic contează în Statistici, Făcute pentru tine și Your DJ, iar conversiile lor sunt limitate, ca o aplicație să nu țină serverul ocupat.
- **Scrobble-urile Last.fm nu se mai pierd** când Last.fm nu răspunde: sunt păstrate și trimise mai târziu. Timpul pe pauză nu mai contează ca ascultare, iar numărul de redări trece de 1.
- **Copiile de siguranță nu mai blochează serverul** cât se fac, iar o copie care eșuează pe parcurs nu le mai ține pe loc pe următoarele.
- **Aplicația de telefon:** blocarea iPhone-ului în timpul unui Cast nu mai aduce redarea înapoi pe telefon. **Conectează un TV** arată dispozitivul și locul de unde cere înainte să aprobi. Ștergerea unui server salvat întreabă întâi, spune ce șterge și deconectează telefonul de la el. O descărcare convertită care eșuează pe parcurs nu mai e salvată ca film întreg.
- **Web:** **Admin → Rețea** nu se mai blochează când adresa publică nu are https://, profilurile pentru copii create în **Admin → Utilizatori** folosesc setările tale implicite pentru copii, iar Calitatea automată nu mai lasă playerul afișat pe pauză după ce schimbă calitatea.
- **Instalatorul:** actualizarea automată săptămânală (și `install.sh --upgrade`) merge din nou; se oprea cu o eroare la fiecare rulare.
- Actualizarea serverului aduce remedierile pentru bibliotecă, autentificare, transcodare, înregistrări și muzică. Schimbările de pe telefon au nevoie de noua aplicație, iar aplicațiile de telefon dinainte de 1.0.26 nu pot activa autentificarea în doi pași (web-ul poate).

**Detectare sigură a bibliotecii și redare mai lină pe iPhone în 1.0.25**

- **Filmele nu mai dispar când un share de rețea se trezește greu.** Un share care răspundea târziu în timpul unei scanări își putea pierde filmele, serialele și istoricul de vizionare al tuturor; reveneau mai târziu ca noi, fără istoric. Acum nu se mai șterge nimic dintr-un folder care nu a răspuns, s-a oprit din răspuns sau nu a putut fi citit.
- **Fișierele noi de pe share-urile de rețea nu mai sunt ratate.** Detectarea automată marca un folder ca verificat înainte ca scanarea să-l fi citit, așa că un share care cădea sau o repornire la jumătate pierdea schimbarea până la următoarea scanare completă. Acum un folder rămâne de verificat până când o scanare confirmă că l-a citit, iar un fișier încă în curs de copiere când a fost găsit este citit din nou după ce copierea se termină.
- **Un share lent nu le mai ține pe loc pe celelalte**, iar așteptarea unui share care nu răspunde nu mai ține ocupat un nucleu de procesor.
- **Scanează toate bibliotecile îți spune când un share era offline.** **Administrare → Sarcini** arată o eroare cu biblioteca și folderele pe care nu le-a putut citi și încearcă din nou după 30 de minute (apoi 1, 2 și 4 ore) în loc de a doua zi. O scanare nu mai rămâne blocată când un share nu mai răspunde la jumătate și nu mai așteaptă ore în șir după miniaturi sau analiza muzicii.
- **Mod prietenos cu discurile:** o bibliotecă împărțită pe mai multe discuri este scanată câte un disc pe rând, iar un disc contează ca terminat doar după ce a fost citit cu adevărat.
- **Se găsesc mai multe automat:** fișierele din foldere legate (symlink), un folder de bibliotecă ce este o legătură spre un share de rețea, două biblioteci pe același folder, un disc montat pe un folder de bibliotecă după pornirea serverului (Linux) și serialele care conțin un folder pe care serverul nu are voie să-l deschidă. Un folder în care se scrie fără oprire, cum ar fi o înregistrare sau o descărcare, nu mai amână alte fișiere noi mai mult de 5 minute, iar discurile montate la cerere pot rămâne adormite când nu sunt folosite.
- **Folderele de sistem, de coș de gunoi și de instantanee sunt ignorate:** lost+found, System Volume Information, coșurile de gunoi NAS (@Recycle, #recycle) și #snapshot. Fișierele adăugate din ele ies din bibliotecă.
- **TV-ul live nu se mai blochează pe iPhone, iPad și Apple TV** la câteva secunde după ce alegi un canal sau după ce un canal se reconectează. Serverul ține acum singur lista de redare a fiecărui canal stabilă, cu bucăți de aceeași lungime, iar un canal pornește cu două bucăți gata. Canalele la definiție standard nu mai sunt mărite la 1080p pe procesor, bucățile vechi nu se mai adună pe disc după o reconectare, iar o calitate părăsită de player nu mai este convertită după câteva secunde.
- **Calitatea automată din aplicația de telefon urmează conexiunea ta.** Își amintește viteza separat pentru Wi-Fi și date mobile, așa că un film pornit pe 4G după ce pleci de acasă nu mai pornește la calitatea de Wi-Fi. Dacă un film se tot oprește să se încarce, aplicația măsoară din nou și trece la o calitate mai mică de unde erai. Telefoanele și tabletele primesc conversii pe măsura ecranului (1440p în loc de 4K pe un iPhone), ceea ce economisește date și munca serverului. Un canal live care nu pornește este încercat încă o dată convertit, ca în browser.
- **Încărcarea nu mai este raportată ca pauză**, așa că nu mai declanșează webhook-uri de pauză, automatizări Home Assistant sau Trakt. Adminii văd în detaliile unei sesiuni când playerul cuiva s-a tot oprit să încarce („Player stalled 3 times (20 s in all)”), iar jurnalul serverului notează asta la sfârșitul sesiunii.
- **Reparat:** dezactivarea subtitrărilor sau schimbarea pistelor nu mai blochează pentru scurt timp aplicația de iPhone în timp ce se încarcă un video.
- Actualizarea serverului aduce reparațiile pentru bibliotecă, scanare și TV live. Schimbările la calitatea automată, încărcare și mărimea după ecran au nevoie de noua aplicație de telefon.

**DJ-ul tău, un meniu pe fiecare piesă și muzică fără semnal în 1.0.24**

- **DJ-ul tău nu mai blochează serverul.** Pe o bibliotecă muzicală mare, de fiecare dată când DJ-ul tău cerea alte piese, serverul se oprea 4–5 secunde și punea pe pauză filmele și muzica tuturor. Acum durează mult sub o jumătate de secundă.
- **Aplicația TV te ține conectat.** Pe televizoarele LG și Samsung, schimbarea profilului sau repornirea serverului după o actualizare te putea trimite înapoi la ecranul de conectare. Acum, un server care repornește arată **Reîncearcă** și rămâi conectat. Butoanele de filtrare precum Gen și An arată un singur contur clar când sunt selectate, nu două, iar bara de sus rămâne plină când derulezi.
- **TV-ul în direct merge mai departe și când apar sincope.** Pe televizoare și în browser, un canal putea merge câteva secunde, se oprea să încarce, apoi pornea din nou. După o sincopă, playerul așteaptă acum să aibă câteva secunde în rezervă, așa că următoarele trec neobservate. Jurnalul serverului arată acum fiecare canal pornit, cum ajunge la player și un avertisment când un canal nu poate fi convertit la fel de repede cum este redat.
- **Un meniu pe fiecare piesă în aplicația de telefon:** redă următorul, adaugă în coadă, adaugă în playlist, pornește radioul, mergi la album sau la artist, descarcă și raportează deteriorată.
- **Muzica merge mai departe și cu semnal slab.** Cât asculți, telefonul salvează din timp piesele următoare (5 implicit, între 0 și 20 la **Setări → Piese pregătite din timp**), pe Wi-Fi sau pe date mobile.
- **Albumele și playlisturile descărcate merg fără conexiune.** După **Descarcă tot** pe un album sau playlist, apare la **Descărcări → Albume și playlisturi** și se redă întreg offline.
- **Descarcă prin Doar Wi-Fi, sau Wi-Fi și date mobile**: o alegere clară în Setări. Doar Wi-Fi rămâne implicit.
- **Mixurile DJ de pe telefon rămân pe ritm.** Tranzițiile încep exact pe bătaie, iar una care nu poate fi ținută în ritm devine o trecere scurtă în loc de două piese decalate.
- **Mai mult în CarPlay și Android Auto.** Ecranul Se redă primește **Amestecă**, **Pornește radioul** și **Raportează deteriorată**. Fila Muzică adaugă Albume, Piese, Radio dintr-o melodie și Descărcări, care merg fără conexiune.
- **Piesele ascultate de pe telefon contează.** Piesele descărcate și cele pregătite din timp se adaugă acum la istoric, la statistici („Dintr-un fișier de pe telefon”), la Last.fm, la ListenBrainz și la DJ-ul tău.
- **Conectări mai sigure.** Tokenul dintr-un link media acum doar redă media, oricum ar fi trimis, deci nu poate citi sau schimba un cont. Telecomanda și actualizările în timp real acceptă doar un bilet de unică folosință (aplicațiile de la 1.0.11 îl folosesc deja). Aplicația de telefon îți cere să te conectezi din nou când un server salvat apare la altă adresă; aplicația Roku nu mai trimite conectarea ta unui server pe care doar îl verifică; iar pagina de start Samsung, LG și Hisense ajunge la un server de pe internet doar prin https://, dacă nu scrii http://.
- **Reparat:** în browser, un video care nu se încărca o dată continua să nu meargă până la reîncărcarea paginii.
- Actualizarea serverului aduce reparațiile pentru DJ-ul tău, aplicația TV, TV-ul în direct și securitatea serverului. Schimbările pentru telefon, Roku și pagina de start Samsung, LG și Hisense cer versiunea nouă a acestor aplicații.

**TV în direct pe iPhone, iPad și Apple TV în 1.0.23**

- **Canalele TV de la un HDHomeRun sau alt tuner TV merg pe iPhone, iPad și Apple TV.** Rămâneau la încărcare pentru că playerul Apple nu poate afișa formatul video trimis de tunere. Acum serverul îl convertește pentru aceste aplicații, așa că nu e nevoie de o actualizare a aplicației. Fiecare canal urmărit pe un dispozitiv Apple este convertit o singură dată, oricâți oameni l-ar urmări. Radioul și canalele TV de pe internet nu se schimbă.

**Alegeri de securitate și o verificare completă în 1.0.21**

- **Ieșirea dintr-un profil pentru copii cere un adult.** Un profil pentru copii care trece la un profil fără PIN cere acum parola titularului contului. Dacă titularul se conectează doar prin autentificare unică, pune un PIN pe acel profil.
- **Înregistrările sunt pentru cei care folosesc DVR-ul.** Doar administratorii și cei care au voie să folosească DVR-ul văd emisiunile înregistrate. Profilurile pentru copii ale acestor conturi văd înregistrările din limita lor de vârstă.
- **Nimeni altcineva nu-ți poate bloca accesul.** Parolele greșite blochează acum un cont doar pentru rețeaua din care vin, așa că altcineva nu te mai poate împiedica să te conectezi. Verificările parolei curente sau ale codului de autentificare în doi pași se opresc după 5 încercări greșite.
- **Linkurile deschid doar conținut media.** Un token de conectare într-o adresă web deschide acum doar videoclipuri, muzică, imagini și descărcări. Alte site-uri web nu-ți mai pot folosi contul din browser, în afară de cele pe care un administrator le adaugă în **Administrare → Rețea → Alte site-uri web**. Scripturile care pun un token în adresă ca să apeleze API-ul trebuie să-l trimită în antetul Authorization.
- **Reparat:** anularea unei înregistrări între două părți ștergea ce se înregistrase deja; setările Casă inteligentă pierdeau ce scriai la câteva secunde; atingerea unei stele de notă pe telefon deschidea un membru al distribuției; butonul Mergi din navigatorul de foldere salva formularul bibliotecii din spatele lui.
- **Playere:** meniul temporizatorului de oprire, Escape, ordinea aleatorie, golirea cozii, Vezi din nou și marcarea ultimei piese sau a ultimei părți dintr-o carte audio ca redată funcționează cum trebuie.
- **Administrare:** sarcinile și scanările bibliotecii nu mai rămân la „Rulează…”, Editează permisiunile în bloc schimbă doar ce ai schimbat, cheile ascunse nu se mai strică atunci când scrii lângă ele, iar erorile autentificării unice apar ca mesaje.
- **Un server mai ușor:** mai puțin cod, iar Administrare → Utilizatori se încarcă cu 3 interogări în baza de date în loc de una pentru fiecare utilizator.

**Seturi DJ mai fluente, notificări la alegere și coperți pentru liste în 1.0.20**

- **Seturile DJ își păstrează tempoul.** Redă ca mix și DJ-ul tău aleg următoarea melodie cu un tempo apropiat de cel curent (jumătatea și dublul contează ca apropiate), așa că setul nu mai sare de la lent la rapid.
- **Mixurile vin la momentul potrivit.** O tranziție începe în ultimul sfert al melodiei care se termină și intră în primul sfert al următoarei, pe o frază sau pe o linie de 8 măsuri: la ieșirea dintr-un breakdown sau outro, nu în mijlocul unui drop, spre introul sau dropul următoarei.
- **Alege-ți notificările** în **Setări → Notificări** (web și aplicație): episoade noi din serialele pe care le urmărești, filme noi, seriale noi, muzică nouă, cărți audio noi, cereri și probleme raportate. Muzica și cărțile audio noi sunt oprite până le pornești. Afli doar despre titluri pe care le poți viziona sau asculta.
- **Listele au copertă.** Listele fără imagine, inclusiv cele importate, primesc o copertă făcută din primele albume, numele lor și o culoare proprie. O copertă aleasă de tine nu este înlocuită niciodată.
- **Un buton Înapoi pe ecranele late** în bara de sus a aplicației web.
- **Detectarea ritmului funcționează în versiunea de sine stătătoare.** Modelul „Beat This!” funcționează acum și în descărcările de sine stătătoare pentru Windows, macOS și Linux, nu doar cu Docker și Node. Și aplicațiile de telefon și TV câștigă: mixurile lor folosesc analiza de ritm și fraze a serverului.
- **OpenRouter (modele gratuite) funcționează din nou.** Presetarea folosește acum routerul de modele gratuite OpenRouter; furnizorii rămași pe modelul gratuit retras Llama 3.3 sunt mutați automat.

**Importuri mai curate în 1.0.19**

- **Importul din Emby, Jellyfin sau Plex nu mai adaugă liste de redare sau colecții goale**: se creează doar dacă ceva din conținutul lor se află în bibliotecile tale. Cele goale create de un import anterior pot fi șterse din pagina Liste de redare.

**Radio, DJ în stil club și raportarea pieselor deteriorate în 1.0.18**

- **Radio în aplicația de telefon.** Pornește un radio de la o piesă, un album, un artist sau o bibliotecă de muzică întreagă, ori alege genul, starea, ritmul și deceniul. **Redarea aleatorie** amestecă biblioteca (sau un singur gen) cu treceri simple între piese, fără mixaje DJ.
- **Your DJ cântă ca într-un club.** O sesiune pornește într-un singur tip de muzică (EDM și dance, hip-hop și rap, latino și reggaeton, manele, un deceniu, muzică de club sau de condus…) și rămâne acolo. **Schimbă ritmul** trece de fiecare dată la alt set, în loc să alterneze între aceleași două.
- **Mixaje mai bune pe telefon.** Trecerile nu mai sună toate la fel: schimbul de bas, ecoul, filtrul și estomparea sună acum diferit și variază de la o piesă la alta. **Înapoi** revine la piesa anterioară în timpul unui mix, în loc să o repornească pe cea curentă. iPhone-urile nu se mai întrerup după un mix lung (pentru asta e nevoie de noua versiune a aplicației).
- **Acum rulează pe telefon se poate derula.** Derulează în jos pentru toată lista Urmează, vizualizatorul întreg sau versurile. Urmează începe mereu cu piesa care rulează, și în modul DJ.
- **Raportează piesele deteriorate cu o singură atingere** în Acum rulează, în aplicație și pe web; atinge din nou ca să anulezi o raportare făcută din greșeală. Administratorii găsesc lista în **Administrare → Piese deteriorate**, pot adăuga fișierele pe care serverul nu le-a putut citi și pot șterge de pe disc piesele selectate, după confirmare. Se șterg doar fișierele din folderele bibliotecii.

**Conectarea cu Plex reparată în 1.0.17**

- **Conectarea cu Plex merge din nou** în Importă playlisturi și Importă istoricul meu. Linkul „Deschide conectarea Plex” se termina cu „We were unable to complete this request”. Acum te conectează, iar codul de 4 caractere îl poți introduce în continuare la plex.tv/link de pe orice dispozitiv.

**Playlisturi pe tipuri, numerele din Top 10 în aplicație și muzică nouă pentru ascultătorii noi în 1.0.16**

- **Playlisturile sunt separate pe tipuri.** Playlisturi are file pentru Muzică, Podcasturi, Cărți audio și Alte materiale, pe web și în aplicațiile de telefon și TV. „Adaugă la playlist” oferă doar playlisturi de același tip, iar un playlist nou ia tipul primului lucru adăugat. Playlisturile existente sunt încadrate după ce sunt majoritatea elementelor lor.
- **Top 10 își arată numerele în aplicațiile de telefon și TV**, aceleași cifre mari conturate ca pe web.
- **Ascultătorii noi primesc muzică nouă.** Până când apreciezi melodii sau asculți câteva, Făcute pentru tine și DJ-ul tău pornesc de la muzica adăugată cel mai recent pe server și lansată cel mai recent, în loc să aștepte un istoric de ascultare.

**Propriile tale imagini pentru mai multe filme în 1.0.15**

- **Dosarele de filme cu un punct în nume** („Guardians of the Galaxy Vol. 2 (2017)”, „U.S. Marshals (1998)”, „J. Edgar (2011)”) folosesc acum posterul, fundalul, logo-ul și movie.nfo din acel dosar în locul imaginilor de pe internet. Istoricul vizionărilor se păstrează. Se actualizează la următoarea scanare a bibliotecii.

**Remedieri de securitate în versiunea 1.0.14**

- **Imagini**: adresele imaginilor nu mai pot fi deduse din numele fișierelor, așa că fotografiile și celelalte imagini din directoarele tale nu mai pot fi deschise prin ghicire. Aplicațiile folosesc singure noile adrese.
- **Subtitrări**: un fișier de subtitrare descărcat sau aflat lângă videoclip care nu este de fapt o subtitrare este refuzat în loc să fie deschis.
- **Conectarea din rețeaua de acasă**: profilurile fără parolă sunt oferite doar pe pagina serverului însuși, deschisă prin adresa IP, un nume din rețeaua de acasă (de exemplu nas.local) sau adresa publică setată în Setări. Cu alte nume se cere parola. Un server nou poate fi configurat doar de pe propria pagină.
- **Limite**: un podcast păstrează cele mai noi 5.000 de episoade, iar importul istoricului din propriul server Plex, Jellyfin sau Emby citește o cantitate limitată de date.
- **Legături în biblioteci**: pe Windows sunt blocate legăturile către directoare ascunse ale conturilor, partajări administrative (C$) și căi de dispozitiv; pe macOS, și cele către directoarele sistemului și ~/Library.
- **PIN**: setarea sau schimbarea unui PIN cere acum parola actuală, ca nimeni să nu-și poată seta propriul PIN într-o sesiune rămasă deschisă. Un link de resetare a parolei șterge și PIN-ul.
- **Fișierele serverului**: pe Linux și Docker baza de date și copiile de rezervă pot fi citite doar de contul sub care rulează Vibe.
- **Instalatorul Docker**: cu Caddy, nginx sau un tunel Cloudflare, Vibe crede adresele clienților doar de la acel proxy, nu de la orice container din aceeași rețea Docker. Rulează instalatorul cu --upgrade ca să se aplice.

**Remedieri de imagini în 1.0.12**

- **Fotografiile artiștilor se completează singure**: pentru artiștii și albumele fără imagine se caută din nou una, după o zi, apoi tot mai rar. Bibliotecile preluate înainte de apariția fotografiilor de artiști de la Deezer se actualizează în următoarele zile.
- **Albumele creditate mai multor artiști** („J Balvin; Bad Bunny”) arată imaginea primului artist din biblioteca ta până când se găsește una proprie.
- **Postere pe Windows**: imaginile salvate lângă fișierele tale se văd din nou când literele mari și mici ale dosarului diferă de calea bibliotecii.
- **Conținutul nou este găsit din nou cu verificarea automată sau programată**: o repornire nu mai face serverul să rateze ce s-a schimbat cât a fost oprit.

**Adu-ți playlisturile din alte servicii în 1.0.10**

- **Importă playlisturi** din Spotify, Tidal, YouTube / YouTube Music, Deezer sau Plex, ori dintr-un fișier exportat (datele contului Spotify, Exportify, TuneMyMusic, Soundiiz, Google Takeout, CSV, M3U, XSPF). Mergi la **Playlisturi → Importă playlisturi**. Poți aduce și **melodiile apreciate**.
- **Fiecare melodie e potrivită cu una din biblioteca ta.** Cele pe care serverul nu le are sunt sărite și listate, iar lista se poate descărca. Cele care nu sunt o potrivire sigură (altă versiune, se potrivesc doar unii artiști) sunt adăugate și apar la **De verificat**.
- **Un import nou completează playlistul**: se adaugă doar melodiile noi la sursă, iar cele scoase de tine nu revin.
- **Autentificările tale nu sunt salvate niciodată**: MediaMax îți citește playlisturile și uită autentificarea în cel mult 30 de minute.
- **Administratori**: linkurile Deezer și YouTube, Plex și fișierele funcționează imediat. Autentificarea cu Spotify, Tidal și Google necesită câte o aplicație de dezvoltator gratuită; **Admin → Setări server → Import playlisturi** te ghidează pas cu pas.

**Postere, imagini și conținut nou în 1.0.9**

- **Suprapuneri pe postere**: evaluări și insigne pe postere, pentru fiecare profil, în **Setări → Afișare → Suprapuneri pe postere**, cu previzualizare. Pornește evaluările și insignele separat.
  - **Evaluări**: până la patru surse în ordinea ta (IMDb, Rotten Tomatoes, Metacritic, TMDB, Trakt, Letterboxd și altele), sus sau jos, ca bară, blocuri sau minimal. Un titlu fără scor de la o sursă aleasă poate arăta următoarea evaluare pe care o are.
  - **Insigne**: NOU, rezoluție, HDR, Dolby Vision, Atmos, codec video, format audio, canale, clasificare de vârstă și ediție, în ordinea aleasă, în orice colț, în trei mărimi.
- **Schimbă imaginile**: **administratorii** aleg posterul, fundalul, logoul sau miniatura unui titlu din tot ce au TMDB și fanart.tv, din **Mai multe → Schimbă imaginile**. Imaginea aleasă rămâne la actualizarea metadatelor.
- **Imagini pentru titlurile care nu au**: titlurile fără metadate arată o imagine generată în culoarea lor. **Administratorii** pot rula **Generează miniaturile lipsă** pentru a crea postere dintr-un cadru al videoclipului. Imaginile reale le înlocuiesc imediat ce se găsesc metadatele.
- **Coperte pentru toate mixurile Făcut pentru tine**, Melodii apreciate și Lansări noi.
- **Metadatele care nu s-au putut încărca sunt cerute din nou**: când TMDB nu răspunde sau e aglomerat, titlurile nu mai rămân fără metadate definitiv. Noua sarcină **Completează metadatele lipsă** reîncearcă, din ce în ce mai rar.
- **Conținutul nou de pe unitățile de rețea este găsit mai repede**: unitățile mapate, partajările montate și folderele WSL și Docker Desktop sunt verificate periodic (la 15 minute, până la 5), acolo unde urmărirea în timp real nu vede schimbările. **Pe Windows**, partajările de rețea sunt urmărite și în timp real, deci conținutul nou apare într-un minut.

**Melodii recunoscute după cum sună în 1.0.8**

- **Radioul și mixurile potrivesc melodiile după cum sună**: fiecare melodie este acum măsurată mult mai bogat (timbru, ritm, armonie, voce și dinamică), iar radioul, Fără sfârșit, Redă ca mix, DJ-ul tău și Similare o folosesc ca să găsească melodii care sună cu adevărat la fel.
- **Melodiile fără gen primesc un stil învățat din felul în care sună**, ca să ajungă în tipul potrivit de muzică. **Genurile setate de tine sau de etichetele tale nu se schimbă niciodată**: genurile afișate în bibliotecă rămân cum sunt, iar un stil învățat nu înlocuiește niciodată genurile proprii ale unei melodii, pe cele ale albumului sau artistului ori pe cele online.
- **Melodiile de Crăciun fără etichete sunt recunoscute după sunet doar după ce învățarea se dovedește precisă** pe melodiile tale etichetate. **Administratorii** pot urmări învățarea la **Acuratețea învățării**, care arată *încă nu* până când există cel puțin 200 de melodii etichetate în cel puțin două familii de genuri, unele cu genuri proprii sau online.
- **Totul se întâmplă pe serverul tău**: nu se trimite nimic nicăieri.
- **Prima analiză de după actualizare îți măsoară melodiile existente în fundal**, câteva mii la fiecare rulare, așa că o bibliotecă mare are nevoie de mai multe rulări. **Administratorii** o pot urmări în **Administrare → Setări server → Metadate → Identificare muzică**.

**Detectarea bătăilor cu AI în 1.0.7**

- **Opțional: modelul AI Beat This!** găsește bătăile și primul timp al fiecărei măsuri mai sigur decât analiza integrată. Ajută mai ales la hip-hop, drum and bass și la piesele cu hi-hat puternic pe contratimp. Automix și mixurile DJ aliniază astfel măsurile pe bătaia corectă.
- **Administratorii** îl activează din **Administrare → Setări server → AI DJ → Detectarea bătăilor**. Descarcă aproximativ 83 MB plus mediul AI nativ și rulează în fundal, cam 10 secunde pe piesă cu 4 nuclee. Mixurile nu îl așteaptă niciodată.
- **Setări karaoke**: cardul modelului nu mai apare înghesuit într-o coloană îngustă.

**Automix mai lin în 1.0.6**

- **Schimbul de bas e mai lin** în Automix din playerul web și în mixurile DJ. Cele două linii de bas se încrucișează pe o măsură sau două, în loc să se schimbe dintr-odată. Basul piesei care iese rămâne și ușor sub cel nou, în loc să fie tăiat.
- **Setarea Secunde de tranziție funcționează acum în aplicațiile de telefon și TV** când Automix e oprit. Înainte o ignorau.
- **Crossfade-urile se potrivesc pieselor.** Când două piese nu pot fi sincronizate pe beat, Automix face un crossfade de aproximativ 6 secunde dacă seamănă. Dacă diferă ca tonalitate, energie, tempo sau volum, crossfade-ul durează 2–4 secunde.
- **Automix păstrează piesele întregi.**
  - Sare cel mult 10 secunde din introducerea piesei următoare.
  - Lasă neredate cel mult 20 de secunde din piesa curentă.
  - Piesa curentă cântă cel puțin jumătate din durată (sau 30 de secunde) înainte de mix.
  - După mix se aud cel puțin 10 secunde din piesa următoare.
- **Aplicațiile de telefon și TV** pot schimba doar volumul, așa că Automix-ul lor folosește acum crossfade-uri scurte și curate, în loc să imite efecte de egalizator. Două linii de bas complete nu mai cântă mult timp împreună.

**Melodii recunoscute după sunet și după nume în 1.0.5**

- **Radioul, mixurile și DJ-ul tău îți cunosc mai bine melodiile**: genurile fiecărei melodii și artiștii similari sunt căutați pe MusicBrainz, ListenBrainz și, când serverul are o cheie Last.fm, pe Last.fm, așa că și melodiile cu etichete de gen lipsă sau vagi ajung în felul potrivit de muzică. Genurile afișate în bibliotecă nu se schimbă.
- **Mai multe melodii sunt identificate după sunet**: cu o cheie AcoustID și identificarea automată activată, este identificată fiecare melodie fără id MusicBrainz, nu doar cele fără etichete. Melodiile cu etichete de artist și titlu își păstrează titlul.
- **Se trimite doar identitatea melodiilor**: amprente audio, id-uri MusicBrainz, artist și titlu. Nimic despre tine sau despre ce asculți.
- **Administratorii** o pot dezactiva, îi pot vedea progresul sau o pot porni imediat din **Administrare → Setări server → Metadate → Identificarea muzicii**.

**Muzică ce rămâne în stil în 1.0.5**

- **Radioul, Endless și DJ-ul tău rămân în felul de muzică de la care ai pornit**: un radio de rock nu mai sare la dance sau drum and bass. Se extind la stiluri apropiate doar când biblioteca ta are prea puține piese de acel fel, iar **Schimbă ritmul** din DJ-ul tău schimbă stilul intenționat.
- **Piesele de Crăciun se aud doar când le ceri**: nu în radio, Endless, Daily Mix, Discover Weekly sau butonul **Mix** pentru o bibliotecă întreagă, un folder, un artist sau un gen. Cere-i DJ-ului *„Christmas music”*, pornește un radio de la o colindă sau redă un album ori un playlist. Între 1 decembrie și 6 ianuarie apare un **Mix de Crăciun** în **Făcute pentru tine**.
- **Mix** redă în serii de același stil.
- **Administratorii** pot corecta o greșeală cu **Muzică de Crăciun** în fereastra de editare a unui album sau a unei piese.

**Detectarea fișierelor noi în 1.0.4**

- **Filmele și episoadele noi de pe o partajare în rețea apar în câteva minute**: folderele de pe căi `\\server\partajare` și mount-uri de rețea pe Linux sunt verificate implicit la 15 minute (înainte la 6 ore), iar intervalul poate coborî până la 5 în **Administrare → Stocare → Interoghează la fiecare (minute)**. O valoare salvată anterior se păstrează, așa că micșoreaz-o acolo dacă este încă 360.
- **Fiecare verificare scanează doar folderele care s-au schimbat**, nu toată biblioteca, așa că nu încetinește ce se redă.
- **Un folder de bibliotecă ce nu putea fi accesat la pornirea serverului** (NAS adormit sau offline, disc încă nemontat) este încercat din nou la câteva minute și scanat când revine. Înainte, nu era urmărit până la următoarea repornire.

**Confidențialitate și securitate în 1.0.3**

- **Serviciile AI găzduite au nevoie de permisiunea ta**: când serverul folosește un serviciu AI găzduit (de exemplu OpenAI sau ElevenLabs) pentru Întreabă, DJ-ul AI sau rezumate, aplicațiile de telefon și TV te întreabă înainte ca el să primească întrebările tale, cererile către DJ și titlurile pe care le redai. Poți schimba răspunsul oricând în **Setări → Servicii AI**. AI-ul care rulează pe server sau în rețeaua de acasă funcționează ca înainte.
- **Întreabă trimite întrebarea când apeși căutare sau Întreabă**, nu cât timp încă scrii.
- **Serverele de pe internet au nevoie de HTTPS** în aplicațiile de telefon și TV. În rețeaua de acasă, aplicația te întreabă înainte să se conecteze fără criptare.

**Remediere de securitate în 1.0.2**

- **Windows, modul aplicație în bara de sistem**: acum doar contul Windows care rulează Vibe (și administratorii) poate deschide folderul de date. Programul de instalare lăsa orice utilizator al PC-ului să îl citească și să îl modifice, inclusiv baza de date cu hash-urile parolelor și cheile furnizorilor. Actualizarea corectează singură permisiunile folderului.
- Pornită dintr-un alt cont Windows, aplicația din bara de sistem spune acum pentru ce cont este configurat Vibe, în loc să încerce să pornească un server care nu își poate deschide datele.

**Tot în 1.0.2**

- **Autentificarea unică funcționează din nou în aplicația de telefon**: conectarea cu butonul SSO al serverului (Authentik, Keycloak, Google…) eșua începând cu 0.9.21.

**Remedieri de securitate în 1.0.1**

- **Asocierea unui televizor sau telefon cu un cod** arată acum ce dispozitiv cere și dacă este în rețeaua ta de acasă înainte să aprobi, ca un cod primit de la altcineva într-un link să nu poată conecta pe ascuns dispozitivul lor la contul tău.
- **Schimbarea sau resetarea parolei șterge și PIN-ul**: setează un PIN nou după aceea în **Setări → Securitate** dacă folosești unul.
- **Limite mai stricte pentru linkuri și chei API**: un link media (`token=` din adresa unui stream) poate doar să redea, iar schimbarea autentificării unice, a ecranului de conectare sau a accesului de la distanță cere un administrator conectat pe un dispozitiv, nu o cheie API.
- Aplicațiile de telefon și TV nu mai trimit datele tale de conectare unui furnizor IPTV când un canal live este redat direct de la el, iar importurile, fișierele podcast și cererile DLNA sunt verificate mai strict.

**Imagine**

- **HDR arată corect peste tot**: previzualizările din bara de derulare și miniaturile episoadelor din filmele HDR au acum culorile reale, nu un aspect gri și spălăcit.
- **Alege cum e convertit HDR în SDR**: unsprezece curbe de tone mapping (BT.2390, BT.2446 Method A, Spline, SMPTE ST 2094, Hable, Reinhard, Möbius și altele), cu câte una diferită pentru fiecare format HDR, dacă vrei.

**Subtitrări**

- **Subtitrări încorporate pe GPU**: când un dispozitiv nu poate afișa singur o pistă de subtitrări, plăcile video Intel, AMD și NVIDIA o desenează acum în imagine fără ca videoclipul să părăsească GPU-ul, așa că filmele 4K rulează fluent. Și subtitrările Blu-ray umplu acum corect o imagine 4K.
- **Subtitrările-imagine devin text**: pistele de subtitrări Blu-ray, DVD și DVB pot fi convertite în text, așa că dispozitivele care nu le pot desena primesc text curat în loc de imagini încorporate (e nevoie de Tesseract pe server).
- **Filtru de înjurături și înlocuiri de cuvinte** pentru subtitrări, pe profil, activate implicit pentru profilurile Copii (**Setări → Subtitrări**).

**Pentru administratori**

- **Mai multe GPU-uri**: modul de transcodare **Avansat** listează GPU-urile în ordinea în care se folosesc, fiecare cu propria limită, setări de encoder și condiții (doar HDR, anumite codecuri, utilizatori sau biblioteci…), cu echilibrarea încărcării și variante de rezervă când unul cade. Același GPU poate apărea de două ori cu setări diferite.
- **GPU-urile altor calculatoare**: asociază un calculator cu Windows, Linux sau Mac ca **worker la distanță**, iar GPU-ul lui transcodează pentru acest server. Citește filmele de pe server, deci nu ai nevoie de foldere partajate, iar dacă dispare în mijlocul unui film, redarea continuă.
- **Detectează hardware-ul de transcodare** este acum o sarcină programată care retestează singură când se schimbă GPU-urile sau driverele și testează și încorporarea subtitrărilor pe GPU.
- Panoul de control arată ce GPU rulează fiecare transcodare, curba de tone mapping și unde sunt încorporate subtitrările.

**De la 0.9.0**

- **Melodii tematice pe Android TV**: aplicația Android TV redă acum și ea încet melodia tematică a unui film sau serial pe pagina lui și se oprește când pornești redarea sau părăsești pagina. Se oprește din **Setări → Redare → TV**.
- **Metadatele tale au prioritate**: fișierele `.nfo` și imaginile din dosarul unui titlu (`poster.jpg`, `fanart.jpg`, `logo.png`…) au acum mereu prioritate față de metadatele online, la fiecare scanare, iar sursele online nu mai suprascriu ce spune un NFO (câmpurile blocate câștigă în continuare în fața ambelor). Un NFO sau o imagine adăugate după prima scanare sunt preluate la scanarea următoare sau cu **Reîmprospătează metadatele**, care acum citește mai întâi dosarul.
- **Melodii tematice și videoclipuri de fundal**: pagina unui film sau serial redă încet melodia tematică (`theme.mp3` sau un dosar `theme-music`) și, fără sunet, videoclipul de fundal (un dosar `backdrops`). Fiecare se poate opri din **Setări → Afișare**.
- **Telecomanda funcționează în playerul de pe TV**: pe televizoarele Samsung, LG și Hisense, Sus sau Jos afișează acum comenzile playerului, iar săgețile se mută între ele, ca să ajungi la **Audio și subtitrări**, calitate și celelalte butoane (înainte, Sus și Jos schimbau volumul, iar Stânga și Dreapta săreau mereu). OK pune pauză și afișează comenzile, iar Înapoi le ascunde înainte să ieși din player. Un titlu din **Continuă vizionarea** deschide acum pagina lui cu **Continuă** selectat și alegerile de audio și subtitrări alături, în loc să pornească direct.
- **Pagini mai ușoare pe televizoare**: pe televizoarele Samsung, LG și Hisense, afișele și imaginile se încarcă acum pe măsură ce se apropie de ecran, nu toate odată (televizoarele Samsung mai vechi descărcau toate imaginile din pagină), ghidul TV și TV live încarcă canalele în loturi mai mici, iar Acasă, bibliotecile și căutarea trimit televizoarelor doar ce arată cardurile lor. Acasă încarcă cam jumătate din imagini la deschidere, iar ghidul TV cam jumătate din date.
- **Un ecran principal mai ușor pe televizoare**: Samsung, LG, Hisense și Android TV afișează un ecran principal mai scurt (prezentarea cu titluri recomandate, Continuă vizionarea, Urmează, noutățile, TV live și recomandările, cu mai puține titluri pe rând), așa că se deschide mai repede, iar telecomanda se mișcă fluid. Prezentarea cu titluri recomandate trece acum singură mai departe și pe televizoare. Telefoanele, tabletele și calculatoarele păstrează ecranul principal complet.
- **Navigare mai fluidă cu telecomanda pe televizoarele Samsung, LG și Hisense**: cardul de previzualizare așteaptă acum 2,5 secunde înainte să se deschidă, deschiderea și închiderea lui nu mai blochează televizorul, iar cu el deschis Stânga/Dreapta merg la titlul următor în loc să intre în card. Navigarea printr-o bibliotecă mare rămâne rapidă oricâte postere s-au încărcat, iar apăsările făcute cât televizorul era ocupat nu se mai adună ca să sară peste mai multe titluri deodată.
- **Lățimea de bandă a streamingului în Prezentarea generală**: **Administrare → Prezentare generală** arată ce transmite serverul acum (rețeaua de acasă și la distanță), cu un grafic pe 24 de ore, iar fiecare stream din **Acum rulează** arată lățimea de bandă pe care o folosește și viteza conexiunii spectatorului. Selectează titlul unui stream ca să-l deschizi.
- **Trailere în Descoperă**: filmele și serialele din Descoperă au un buton **Trailer**, ca să-l vezi înainte să le ceri.
- **Normal sau mix DJ**: playerul de muzică are un comutator vizibil între redarea normală și mixul DJ (tranziții line, pe ritm), în ecranul Se redă acum.
- **Egalizator** pentru muzică în aplicația web și pe televizoare (**Se redă acum → EQ**), cu presetări și setările tale, păstrate pe fiecare dispozitiv.
- **Aranjează-ți canalele**: fiecare profil poate pune canalele TV live în ordinea sa (**TV live → Aranjează**); lista de canale, ghidul și rândurile TV live din ecranul principal o urmează pe toate dispozitivele.
- **Etichete pentru muzica explicită**: melodiile și albumele marcate explicit afișează o insignă **E** în aplicație, în mini-player, pe ecranul de blocare, în CarPlay și Android Auto. Vibe o citește din etichetele fișierelor și de pe Deezer.
- **Deezer pentru imagini și informații muzicale**: gratuit și fără cheie, adaugă fotografii ale artiștilor, coperți mari, genuri, case de discuri și date de lansare. Este pornit implicit (**Administrare → Metadate**); prima scanare după actualizare recitește etichetele muzicii.
- **Radio în mini-player**: posturile de radio de pe un HDHomeRun sau dintr-un playlist se aud în mini-playerul de muzică precum o melodie și apar în CarPlay și Android Auto (**Muzică → Radio**). Telefoanele și tabletele au nevoie de actualizarea aplicației pentru CarPlay și Android Auto.
- **Profilurile pentru copii omit muzica explicită**: melodiile marcate explicit sunt ascunse în profilurile pentru copii și nu se redau niciodată, în albume, playlisturi, mixuri și radio. Orice profil poate porni sau opri **Omite muzica explicită** în setările profilului, iar administratorii aleg valoarea implicită pentru profilurile noi pentru copii (**Administrare → Utilizatori → Setări profiluri**).
- Workerii la distanță rulează doar comenzile de care are nevoie o transcodare: verificarea comenzilor a fost înăsprită de două ori (actualizează și workerii, nu doar serverul), iar tone mapping-ul cu libplacebo funcționează acum pe ei.
- Un worker care se reconectează după o scurtă întrerupere a rețelei nu-și mai lasă filmele blocate; ele continuă pe următoarea intrare.
- Cu mai multe GPU-uri, trecerea de la o intrare la alta continuă redarea pe orice dispozitiv (HEVC nu e trimis niciodată într-un format pe care playerul nu-l poate citi), iar HEVC pe GPU-ul unui worker la distanță e oferit dispozitivelor care îl pot reda.
- Filtrul de înjurături nu mai ascunde cuvinte obișnuite ("curve", "arse" din română).
- Filmele din sursele TV live în MKV sau TS rulează cu imagine și pe toată durata: sunt verificate o dată la prima redare, în loc să fie luate drept audio.
- Fișierele de subtitrări în codificări mai vechi (Windows-1252, ISO-8859) își păstrează rândurile cu diacritice.
- Filtrul de înjurături și înlocuirile de cuvinte se aplică și pe Cast și în Vibe player din aplicație.
- Un film pus pe pauză nu mai ține serverul ocupat cu codarea până la final; schimbarea calității pornește de unde ești; un stream oprit răspunde imediat, nu după 45 de secunde.
- Asocierea unui worker la distanță de pe calculatorul serverului arată adresa de rețea, nu "localhost"; Copiază funcționează pe paginile http simple.
- Redenumirea sau mutarea folderului unui film sau serial păstrează pentru toți starea de vizionare, punctele de reluare, favoritele, Lista mea și colecțiile.
- Scanări de bibliotecă: episoadele cu nume în stil scene ("S01E05.720p") primesc titlurile reale, filmele fără an dintr-un folder comun sunt filme separate, un serial numit "Extras" sau un folder de filme "Shorts" nu mai sunt ascunse, iar un serial împărțit între două foldere de bibliotecă e un singur serial.
- Filtrul Vizionat și sortarea Redat ultima dată funcționează pentru seriale; Aleatoriu nu mai repetă titluri la derulare; colecțiile numără doar ce poate vedea fiecare profil.
- TV live: un răspuns gol de la un furnizor nu mai șterge lista de canale (cu numerele și numele tale) sau filmele sale; apar episoadele noi ale serialelor din acele surse; emisiunile fără oră de final rămân în ghid.
- Înregistrări: un stream care se întrerupe pe parcurs e reluat și lipit, în loc să fie salvat incomplet; aceeași emisiune pe două canale se înregistrează în două fișiere; regulile de serial pentru un anumit canal găsesc toate difuzările.
- Albumele compilație rămân un singur album; titlurile podcasturilor își afișează apostrofurile.
- **Español, Français și Italiano**: interfața e acum și în spaniolă, franceză și italiană (**Setări → Afișare → Limbă**), iar româna poate fi aleasă ca limbă preferată pentru subtitrări și audio.
- **Fiecare ecran în limba ta**: peste 100 de locuri care încă arătau cuvinte în engleză în spaniolă, franceză, italiană și română (ecranele de playlisturi și colecții, numărătorile din bibliotecă, cotele de cereri, rolurile din distribuție și echipă, statisticile playerului, listele de dispozitive, antetele CarPlay și Android Auto, mesajele de eroare…) sunt acum traduse, iar propozițiile nu mai sunt lipite din bucăți în engleză.
- **Ajutor în limba ta**: toate articolele din Centrul de ajutor sunt acum și în spaniolă, franceză, italiană și română, iar căutarea funcționează în limba ta.
- Rândul **De ce** din player (în *Statistici detaliate*) și panoul de administrare explică transcodarea în limba ta, iar pagina "Serverul nu răspunde" o vorbește și ea.
- Numele dispozitivelor nu mai amestecă limbile: browserele se conectează de exemplu ca "Chrome · Windows" (cele existente sunt redenumite la actualizare).
- Și paginile de administrare îți vorbesc limba: raportul de detectare a hardware-ului, detaliile fiecărui stream din panou, progresul importului, starea descărcărilor și aceste note de versiune.
- **Subtitrările denumite după limbă** ("Film.English.srt", "Subs/English.srt", "Subs/2_Romanian.srt") sunt recunoscute, așa că limba preferată pentru subtitrări le pornește (înainte erau oferite, dar niciodată alese automat). Rescanează biblioteca pentru a le detecta.
- **Alege audio și subtitrările înainte să apeși Redă**: pagina unui film sau episod are selectoare de audio și subtitrări lângă Redă (web, TV și aplicația de telefon). *Automat* arată ce ar alege preferințele tale.
- **Pornește radioul** de la melodia care rulează funcționează în bibliotecile mari de muzică (eșua cu "No playable tracks for that seed").
- **Făcute pentru tine**: Mix zilnic 1–4 și Pe repeat în fiecare zi, Descoperiri săptămânale lunea și Nou pe {{product}} vinerea, create din ce ascultă și apreciază fiecare persoană. Sunt private, nu pot fi modificate și apar într-un rând **Făcute pentru tine** pe ecranul principal, pe pagina bibliotecii de muzică și în Playlisturi; cine abia a început să asculte vede de cât mai are nevoie ca să le primească. Rândul e activ implicit; administratorii îl pot ascunde din **Studio de branding → Rânduri pe ecranul principal**. Vezi [Melodii apreciate, playlisturi partajate și Făcute pentru tine](help:made-for-you).
- **Melodii apreciate**: fiecare melodie are o inimă (liste de piese, playerul de muzică, Acum rulează, coada), iar melodiile apreciate se adună într-un playlist **Melodii apreciate**, cele mai noi primele, în fruntea playlisturilor tale.
- **Partajează un playlist** cu toți cei de pe server, cu **Partajează cu toată lumea** de pe pagina lui. Playlisturile rămân private până faci asta (nici administratorii nu le văd). Acum îți poți redenumi playlisturile și reordona melodiile (trăgându-le sau cu **Mută mai sus** / **Mută mai jos**), iar oricine poate folosi **Salvează o copie** la un playlist partajat sau făcut pentru el. Aplicațiile Subsonic văd playlisturile partajate ca publice.
- **Radio din toată biblioteca**: **Pornește radioul**, DJ-ul tău și mixurile aleg acum din toate melodiile pe care ai voie să le asculți, nu doar dintr-o parte a unei biblioteci mari.
- **Lansări noi** (vinerea): albume, EP-uri și single-uri noi de la artiștii pe care îi asculți, pe care serverul nu le are încă, fiecare cu un buton **Cere** care arată apoi **Cerut** și, la final, **Disponibil**.
- Actualizează aplicația pentru telefon și TV ca să ai inimile, Făcute pentru tine, Lansări noi și butoanele de partajare a playlisturilor; playlisturile partajate, Melodii apreciate și noul radio funcționează deja cu aplicația actuală.
- **Ecranul Se redă acum încape pe telefoanele mici**: pe iPhone-urile mici, butoanele de redare, pauză și salt nu mai ies din ecranul Se redă acum al aplicației de telefon; coperta se micșorează ca să le facă loc.
- **Descărcări pentru fiecare persoană**: pe un telefon sau o tabletă comună, fiecare persoană și profil vede, redă și șterge doar propriile descărcări, iar progresul offline se trimite în contul propriu. Descărcările făcute înainte de această actualizare îi revin titularului contului, niciodată unui profil pentru copii.
- **Remedieri în aplicația de telefon și TV**: aplicația nu se mai închide când e deschisă dintr-un link; muzica se oprește când te deconectezi sau schimbi profilul; telecomanda TV nu mai pornește muzică ascunsă; conectarea unui Chromecast păstrează muzica pe pauză; Se redă acum încape pe telefoanele în modul peisaj și pe iPad; listele se actualizează după o modificare; mini playerul nu mai acoperă butoanele; antetul ghidului TV încape pe telefoanele mici; etichetele lungi trec pe rândul următor; aplicația se reconectează singură după ce a fost offline.
- **Remedieri pe web**: paginile de film și episod încap din nou pe telefon când apar selectoarele de audio și subtitrări; meniul melodiei (⋯) se vede pe telefon și poate fi atins cu telecomanda TV; eroarea de autentificare e tradusă.
- **Înregistrări și Subsonic**: regulile de serial înregistrează doar canalele pe care proprietarul are voie să le vadă și se opresc când acesta pierde permisiunea; aplicațiile Subsonic nu mai pot descărca atunci când descărcările sunt oprite; controalele fluxurilor de podcast apar doar celor care le pot gestiona.
- **iPhone Duo și telefoane pliabile**: aplicația pentru iPhone e construită acum cu SDK-ul iOS 27.1, așa că umple ambele ecrane ale iPhone-ului pliabil în loc să ruleze într-o fereastră mică, cu benzi negre. Aspectul urmează lățimea și înălțimea ferestrei, astfel încât ecranul exterior scund, Galaxy Z Fold desfăcut și ecranul împărțit pe iPad primesc aspectul potrivit. Ecranele mari au o bară de navigare laterală, Se redă acum umple ecranul, iar playerul video ține comenzile departe de pliu când telefonul e pe jumătate pliat.
- **Mai ușor de folosit**: zone de atingere mai mari, suport complet pentru VoiceOver și TalkBack (inclusiv derularea cărților audio și a podcasturilor), culori mai clare în toate temele, opțiunea „Ca sistemul” pentru modul luminos/întunecat, etichete sub butoanele de acțiune din paginile titlurilor și niciun conținut sub cameră sau decupaj în modul peisaj.
- **Player video**: atinge de două ori partea stângă sau dreaptă ca să sari 10 secunde; glisările pentru luminozitate și volum nu se mai încurcă cu gesturile sistemului; butonul de sărit introducerea nu mai acoperă comenzile.
- **TV**: text mai mare și margini sigure pentru televizoarele care taie marginile imaginii.
- **Android**: tastatura nu mai acoperă câmpurile de autentificare și asociere, plierea telefonului îți păstrează locul, iar gestul înapoi își arată previzualizarea.
- **CarPlay și Android Auto în limba ta**: ecranele din mașină (Urmează, mesajele de încărcare și de eroare, butoanele de salt și de viteză) urmează acum limba aplicației, în engleză, română, spaniolă, franceză și italiană.
- **Confidențialitate în Android Auto**: doar Android Auto, centrul media al mașinii, Asistentul Google, Bluetooth, ecranul de blocare și alte controlere de sistem de încredere pot răsfoi biblioteca prin serviciul pentru mașină; celelalte aplicații pot doar porni și opri redarea, fără să vadă nimic.
- **Mesajele de autentificare traduse**: mesajele „Prea multe încercări” și „Cont blocat” apar acum în limba ta pe web și în aplicația de telefon și TV, cu numărul de minute de așteptat.
- Fiecare client e limitat la 1.200 de cereri pe minut (mult peste utilizarea normală); vezi `MEDIAMAX_RATE_LIMIT`.
- Notele de versiune s-au mutat aici din fereastra care apărea după o actualizare.
- Anii apar "2026" peste tot, nu "2,026".

Vezi [Transcodarea hardware și detectarea hardware-ului](help:admin-transcoding) pentru detalii.
