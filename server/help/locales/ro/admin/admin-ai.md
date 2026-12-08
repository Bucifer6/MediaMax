---
title: Funcții AI (model de limbaj, subtitrări automate, Întreabă, rezumate)
summary: Conectează un singur model de limbaj pentru toate funcțiile AI, generează noaptea subtitrări cu transcriere vocală, pornește căutarea semantică și rezumatele de serial.
section: admin
audience: admin
keywords: ai, inteligență artificială, llm, model de limbaj, ollama, openai, groq, gemini, whisper, whisper.cpp, speech to text, transcriere vocală, transcriere, subtitrări automate, generate automat, traducere, tradu, română, embeddings, căutare semantică, întreabă, ask, rezumat, recap, previously on, anterior în, fereastra de noapte
related: admin-transcoding, admin-storage, admin-backups
order: 19
---

**Administrare → AI** conține tot ce ține de AI în {{product}}. Fiecare funcție merge și fără un model de limbaj; un
model doar le face mai inteligente. Nimic de aici nu este obligatoriu.

## Modelul de limbaj {#the-language-model}

Un singur model este folosit în comun de AI DJ, Întreabă, rezumate și traducerea subtitrărilor (înainte se configura la
AI DJ: modelul DJ pe care îl aveai a fost mutat aici automat).

- **Ollama** sau alt server găzduit de tine (LM Studio, llama.cpp, LocalAI, vLLM) e gratuit și privat. Un model de 3B
  ajunge pentru DJ și Întreabă; pentru **traducerea subtitrărilor în română** folosește unul mai mare (7-8B sau mai
  mult) ori un serviciu găzduit.
- Serviciile găzduite cu plan gratuit (Groq, Gemini, OpenRouter, Mistral, Cerebras) sau cu prețuri foarte mici
  (DeepSeek, OpenAI) au nevoie de o cheie API. Cheia poate fi doar scrisă: nu mai este afișată niciodată.
- **Limita zilnică** numără apelurile tuturor funcțiilor la un loc. Peste limită, fiecare funcție revine discret la
  comportamentul ei de bază până la miezul nopții (UTC). 0 înseamnă fără limită.
- Apasă **Testează modelul** după ce salvezi.

Ce primește un serviciu găzduit: cererile către DJ cu titlurile pieselor, întrebările din Întreabă, descrierile
episoadelor rezumate și replicile de subtitrare care se traduc. Nimic altceva din biblioteca ta.

**Fiecare persoană decide.** Un serviciu de pe acest computer sau din rețeaua locală (Ollama, Piper, un server propriu)
este folosit pentru toată lumea. Unul găzduit este folosit pentru cineva doar după ce a permis: aplicațiile de telefon
și TV întreabă înainte de primul Întreabă, DJ AI sau rezumat, numind fiecare serviciu găzduit, iar oricine își poate
schimba răspunsul în **Setări → Servicii AI** din aplicație. Până când cineva răspunde într-o aplicație, cererile sale din
aplicații folosesc doar serviciile locale sau comportamentul de bază al fiecărei funcții. Aplicația web folosește în
continuare toate serviciile pentru cei care nu au răspuns.

La **Funcții** poți porni sau opri, una câte una, Întreabă, rezumatele, subtitrările automate și folosirea modelului de
către DJ.

## Subtitrări automate {#automatic-subtitles}

Sarcina **Generează subtitrările lipsă** este o *ultimă soluție*: alege doar titlurile care încă nu au nicio subtitrare
în limbile tale după ce sarcina **Descarcă subtitrările lipsă** a avut 12 ore să găsească una. Este oprită implicit.

Pentru fiecare titlu ia pista principală de dialog (nu comentariul), o transformă în audio mono de 16 kHz, o taie la
pauze, rulează transcrierea vocală pe fiecare bucată, aranjează sincronizarea și scrie un fișier SRT. Dacă filmul e
vorbit în altă limbă decât cea pe care o vrei, replicile sunt traduse de modelul de limbaj în loturi (sincronizarea nu
părăsește niciodată serverul, rândurile se păstrează, româna primește ș și ț corecte). Engleza e excepția: whisper
traduce singur în engleză, fără model. Rezultatul trece prin aceeași curățare ca subtitrările descărcate și apare în
fiecare player ca **Generate automat (AI)**, după subtitrările descărcate și cele încorporate.

### Motoare {#engines}

- **whisper.cpp pe acest server** (gratuit). Pe Windows apasă **Descarcă whisper.cpp** pentru programul oficial, apoi
  **Descarcă modelul** ales. Pe Linux sau macOS instalează whisper.cpp din managerul de pachete (de exemplu
  `brew install whisper-cpp`) sau compilează-l. Dacă `whisper-cli` nu este în PATH, setează variabila de mediu
  `VIBE_WHISPER` la calea lui completă și repornește {{product}} (din motive de securitate, paginile de administrare nu
  pot alege un program de rulat). Versiunile mai vechi numesc programul `main`.
- **API de transcriere vocală**: orice endpoint `/audio/transcriptions` compatibil OpenAI, de exemplu un server
  faster-whisper găzduit de tine (`http://localhost:8000/v1`) sau OpenAI.

### Cât durează pe un procesor? {#how-long-does-it-take-on-a-cpu}

Cifre aproximative pentru whisper.cpp pe un procesor Intel desktop modern cu 6 nuclee, folosind 3-4 fire (implicit
jumătate din nuclee, ca redarea să rămână fluidă). Procesoarele mai vechi sau de laptop pot fi de 2-3 ori mai lente.
Quick Sync nu ajută la transcrierea vocală.

| Model | Descărcare | Viteză | Un film de 2 ore | Calitate |
|---|---|---|---|---|
| tiny | 75 MB | ~20-40× timp real | ~3-6 min | Brută; numele și replicile încete au de suferit |
| base | 142 MB | ~10-20× timp real | ~6-12 min | Alegere implicită bună pentru procesor |
| small | 466 MB | ~3-6× timp real | ~20-40 min | Clar mai bună |
| medium | 1.5 GB | ~1-2× timp real | ~1-2 ore | Cea mai bună dintre ele; doar pentru rulări de noapte |

Traducerea adaugă câteva minute per film cu un model găzduit rapid și poate dura mult mai mult cu un model local mare
pe procesor. O fereastră de noapte de 6 ore cu modelul **base** procesează cam 25-50 de filme.

### Fereastra de noapte, prioritate și progres {#night-window-priority-and-progress}

Lucrările pornesc doar în fereastra de noapte (implicit 01:00-07:00, ora serverului), câte una, cu prioritate de proces
scăzută. La sfârșitul ferestrei, lucrarea în curs se oprește și continuă noaptea următoare de la ultima bucată
terminată; la fel și după o repornire. **Rulează acum** procesează coada imediat, ignorând fereastra. Pagina AI arată
coada, lucrarea în curs cu progresul și o estimare a timpului rămas, plus ce s-a făcut recent (cu motivul când un titlu
a fost sărit, de exemplu „necesită un model de limbaj pentru traducere”).

Poți genera și un singur titlu la cerere: deschide **Găsește subtitrări online** pe pagina lui și alege **Generează cu
AI**.

## Întreabă {#ask}

Întreabă îi lasă pe utilizatori să caute cu propriile cuvinte, în engleză sau română, din pagina de căutare (web, TV și
telefon): *„something funny under 90 minutes we haven't seen”*, *„comedii românești din anii 2000”*, *„ca Inception,
dar mai lejer”*. Un analizor integrat înțelege instant durata, deceniile și anii, genurile și stările, văzut sau nu,
notele, limba vorbită, persoanele și „ca ⟨titlu⟩”. Când nu poate explica fiecare cuvânt și există un model conectat,
modelul transformă întrebarea în același tip de filtru (verificat strict înainte de a fi folosit). Rezultatele respectă
mereu accesul la bibliotecă și limitele de control parental ale fiecărui utilizator.

**Potrivirea semantică** (opțională) compară întrebarea și cu subiectele și sloganurile, așa că descrieri ca *„filmul
acela cu jaf și salopete roșii”* funcționează. Pornește-o, alege de unde vin embeddings, salvează, iar sarcina
**Build search embeddings** îți procesează biblioteca în fundal:

- **Acest server**: un model mic în engleză (cam 25 MB), descărcat la prima folosire și rulat pe procesor cu același
  runtime ca AI karaoke. Socotește cam 10-20 de minute pentru 20.000 de filme, o singură dată.
- **Serverul modelului de limbaj**: endpointul lui de embeddings, de exemplu `nomic-embed-text` sau `bge-m3` pe Ollama.
  Modelele multilingve se descurcă mai bine cu întrebările în română.

## Rezumate {#recaps}

Când cineva revine la un serial după o pauză (7 zile implicit) sau începe un sezon nou, pagina episodului și începutul
redării oferă un card **Anterior în…**. E construit doar din episoadele pe care persoana respectivă le-a văzut deja
înainte de cel pe care urmează să-l redea, niciodată din cele de după. Cu un model, este un rezumat scurt de 3-5
fraze; fără, este o listă ordonată cu descrierile acelor episoade. Dacă episodul are un marcaj de rezumat, **Redă clipul
de rezumat** redă doar acea parte. Rezumatele sunt păstrate în cache pentru fiecare persoană și episod.
