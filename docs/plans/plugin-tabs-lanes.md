# Plan: Plugin-UI mit Tabs und Marker-Lanes

Status: umgesetzt, noch nicht committet · 2026-12-16

**Entscheidungen:** Programmdetails und History gehen als Modal auf. Der Filter für offen/done
bleibt in den Lanes (unter „Filter“, wie vorher im Vorschau-Dialog). Render to Disk bleibt im
Upload-Tab, das ⋯-Menü hat kein „Settings…“. „Exports in …“ und „Browser nach Upload öffnen“ aus
dem Wireframe sind nicht gebaut.

**Nachtrag (Wunsch nach dem ersten Stand):** Mini-Timeline, Filter und Bahnköpfe stehen fest oben,
nur die Zeilen scrollen; der Filter ist immer offen, dazu ein Reload-Button. Ein Klick auf einen
Marker setzt den Abspielkopf im Programm (`NleBridge.seekTo`, `Capabilities.seeks`: Resolve,
Premiere, After Effects, Pro Tools, REAPER, Baselight; für FilmCraft, EffectCraft und SoundCraft
fehlt ein bekannter Befehl). PostPin-Marker lassen sich im Browser öffnen (`?marker=<id>` auf der
Review-Seite) und abhaken (`POST …/markers/resolve`, ohne neue API-Version: ein älterer Server
antwortet 404, das Plugin sagt dann, dass der Server ein Update braucht).

Vorlage: Wireframe `wireframes-poc/plugin/b-tabs.html` (Markers tab: „Lanes side by side“).
Branch: `feat/plugin-ui-redesign` (von `main`).

## 1. Ausgangslage

- `MainScreen.svelte` (rund 1000 Zeilen) hält den gesamten Zustand: API-Client, NLE-Verbindung,
  Ziele (`uploadTarget`, `markerTarget`), Render, Sync, History und Toast. Es zeigt alles in einem
  Fluss-Grid: Programm, dann die Pfeile mit den Aktionen, dann PostPin.
- Ein Marker-Sync läuft heute **in einer Richtung pro Aktion**:
  - `planPush` / `planPull`: Jede Funktion lädt beide Seiten selbst (`load`, also ein NLE-Read pro
    Aufruf), paart sie mit `pairMarkers` und sortiert jeden Marker über `syncHash` in Listen ein.
  - `previewPush` / `previewPull` machen daraus `DiffRow`s, deren Key aus Liste und Index besteht
    (`new:3`).
  - `SyncPreviewModal` zeigt diese Zeilen.
  - `applyPush` / `applyPull` legen zuerst ein Backup an und schreiben dann.
- Backups (Marker-Sets) können **heute schon beide Seiten** enthalten:
  - Der Server speichert bei jedem Set den NLE-Snapshot vom Plugin und den PostPin-Snapshot aus der
    eigenen Transaktion.
  - `summary` hat die Felder `nle` und `postpin`. Ein Push mit Done-Markern füllt bereits beide aus.
  - `restoreFromHistory` stellt genau die Seiten wieder her, deren Summary Änderungen enthält.

## 2. Kernfrage: Sync-Logik für Lanes

### Ansatz: ein gemeinsamer Plan aus den bestehenden Regeln, ein Apply mit einem Backup

**Die Regeln bleiben, wie sie sind.** Ich schreibe die Logik nicht neu. Ich teile die bestehenden
Funktionen nur auf, damit die Lanes beide Richtungen aus **einer** Ladung bekommen.

1. **Reine Klassifizierung abspalten**
   - `planPush(context)` wird zu `load(context)` + `classifyPush(loaded)`.
   - `planPull(context)` wird zu `load(context)` + `classifyPull(loaded)`.
   - Beide `classify…` sind pure Funktionen.
   - `planPush` und `planPull` bleiben als dünne Wrapper bestehen, die vorhandenen Tests laufen
     unverändert.

2. **`planLanes(context)`**
   - Lädt einmal (**ein NLE-Read**) und ruft beide `classify…` auf denselben `Loaded` auf.
   - Führt die Ergebnisse pro Marker zu einer `LaneRow` zusammen.
   - **Identität** einer Zeile:
     - die PostPin-Marker-ID, wenn es einen PostPin-Marker gibt (gepaart, nur in PostPin oder in
       PostPin gelöscht über `DeletedMarker.markerId`);
     - sonst `nle:<nleId>`.
     - Die Paarung bleibt `pairMarkers`. Die Lanes wählen also über die **Marker-Identität**, nicht
       über `DiffRow.key`.
   - Eine `LaneRow` enthält:
     - den Zustand pro Seite: `same | new | changed | done | deleted | null`, wie im Wireframe;
     - Timecode, Name, Kategorie und `changes` (aus `describeChanges`);
     - einen `conflict`-Wert;
     - die angebotenen Moves `toPP | toNle | delPP | delNle | outNle`, jeweils mit Verweis auf die
       Planliste und den Index, die der Move auslöst (zum Beispiel `toNle` → `pull:back:2`).
   - Woher die Moves kommen, zeigt die folgende Tabelle. Sie gibt nur die heutigen Listen wieder:

   | heutige Liste                                       | Lane                                    | Move                                |
   | --------------------------------------------------- | --------------------------------------- | ----------------------------------- |
   | push `create`                                       | nur Programm (`new`)                    | `toPP`                              |
   | push `update`                                       | Programm `changed` (bei Konflikt beide) | `toPP`                              |
   | pull `add`                                          | nur PostPin (`new`)                     | `toNle`                             |
   | pull `update`                                       | PostPin `changed` (bei Konflikt beide)  | `toNle`                             |
   | pull `done`                                         | PostPin `done`, im Programm noch da     | `outNle`                            |
   | push `deletedInNle` (= pull `deletedInNle`)         | Programm `deleted` (Schatten)           | `delPP` oder `toNle` (kommt zurück) |
   | pull `deletedInPostPin` (= push `deletedInPostPin`) | PostPin `deleted` (Schatten)            | `delNle` oder `toPP` (kommt zurück) |
   | `link`, `keptIn…` ohne Änderung                     | `=`                                     | keiner                              |
   | pull `doneLeftOut`                                  | nur PostPin, `✓ done`                   | keiner (bleibt in PostPin)          |

3. **Massenaktionen** übersetzen die heutigen Modi auf die Zeilen und beachten den Filter (`SyncScope`):
   - „Send all →“ = `selectionFor(previewPush, "add")`
   - „← Get all“ = `selectionFor(previewPull, "add")`
   - Ist etwas in eine Richtung vorgemerkt, nennt ein Hinweis über der Apply-Leiste, was „Send all“
     / „Get all“ dort ausgelassen haben (Löschungen, Zurückholen), mit „Include n“: merkt nur diese
     Zeilen vor, von Hand vorgemerkte bleiben. Hat „Send all“ / „Get all“ nichts zu nehmen,
     steht der Hinweis gleich da (sonst bliebe nur ein Klick pro Zeile). „Send all“ plus „Include“ entspricht dem
     früheren Match. Ein Split-Menü dafür an den Buttons und das ⋯ zwischen den Bahnen wurden
     ausprobiert und wieder verworfen
   - Pro Zeile ist höchstens ein Move vorgemerkt, der letzte Klick gewinnt.

4. **`applyLanes(context, staged)`**: ein Apply für beide Richtungen.
   - **Erst prüfen, ob die Daten noch stimmen.** Apply lädt neu (das ist der einzige NLE-Read des
     Applys) und rechnet `planLanes` neu. Hat sich eine vorgemerkte Zeile seither geändert
     (anderer Hash auf einer Seite oder der Move wird nicht mehr angeboten), schreibt Apply
     **nichts**. Die Lanes laden dann neu, die noch gültigen Vormerkungen bleiben stehen, und ein
     Hinweis erscheint: „3 markers changed meanwhile, check them again“. Damit ist das Problem
     „Plan nach Push veraltet“ gelöst: Es gibt nur einen frischen Plan, und keine Richtung hängt
     von der anderen ab, weil jeder Marker höchstens einen Move hat.
   - **Die Auswahl übersetzen.** Die Moves werden in die heutigen Keys übersetzt, getrennt für Push
     und Pull. Daraus entstehen ein eingeschränkter `PushPlan` und ein eingeschränkter `PullPlan`.
     Dafür ziehe ich die `pick`-/Scope-Teile aus `applyPush` und `applyPull` in eigene pure
     Funktionen (`selectPush` / `selectPull`).
   - **Ein Backup, beide Seiten:**
     - Ändert sich PostPin: Es gibt **einen** `syncMarkers`-Aufruf (Action `PUSH`). Er enthält
       `nleMarkers` (Snapshot vor allem), die Upserts, die Deletes und die Links, dazu
       `summary: { postpin: …, nle: { added, updated, removed } }` mit den Programm-Änderungen.
       Der Server sichert PostPin in derselben Transaktion. Das ist schon heute so und braucht
       **keine Server-Änderung**.
     - Ändert sich nur das Programm: Es gibt ein `createMarkerSet`-PULL-Set wie heute.
     - Ergebnis: **ein** History-Eintrag. Sein Undo (`restoreFromHistory`) bringt beide Seiten
       zurück.
   - **Reihenfolge**:
     1. `syncMarkers` (Server und Backup). Schlägt das fehl, hat sich noch nichts geändert.
     2. Im Programm entfernen: gelöschte Marker, Done-Marker und Marker, die der Push schließt.
        Alles in einem `removeMarkers`. Das Entfernen kommt zuerst, weil Resolve nur einen Marker
        pro Frame erlaubt.
     3. `ensureCategories` (Baselight) und dann `setMarkers`.
     4. **Ein** `linkMarkers` für alles, was im Programm geschrieben oder herausgenommen wurde.
   - Teilfehler im Programm werden zu Warnungen wie heute. Das Backup existiert, Undo funktioniert.
   - Der Bericht lautet zum Beispiel „Applied: 3 to PostPin, 2 to Resolve.“, dazu kommen die
     bekannten Warnungen und die `markerSetId` für das Undo unter der Meldung.
   - `applyPush` und `applyPull` bleiben als Wrapper über dieselben Teile bestehen. Die UI nutzt
     sie danach nicht mehr, die Tests bleiben aber grün.

5. **Was gleich bleibt:**
   - Löschen nur nach einem Klick (`→✕`, `✕←` oder „Include n“).
   - Done-Marker verlassen das Programm und bleiben in PostPin.
   - `#Kategorie`- und `#Done`-Tags.
   - `customMarkerData` (die Paarung über `nleId` bleibt).
   - `ensureCategories`.
   - Der Filter schränkt nur ein, was geschrieben wird. Der Plan entsteht wie heute immer über alle
     Marker.

6. **Wann die Lanes laden.** Das NLE wird nicht gepollt (REAPER blockiert beim Rendern, Pro Tools
   ist langsam). Die Lanes laden neu:
   - beim Öffnen des Markers-Tabs,
   - beim Wechsel des Exports oder der Timeline,
   - nach Apply und Undo,
   - nach einem Render,
   - über einen ↻-Button,
   - wenn das Panel den Fokus zurückbekommt.

   Während eines Renders wird nicht geladen.

### Nebenwirkung, die mitgezogen wird

Das Web-Tutorial (`guides.remote.ts`) erkennt einen Sync „ins Programm“ heute an `action === "PULL"`.
Ein kombinierter Apply legt ein `PUSH`-Set mit `summary.nle` an. Die Erkennung wird deshalb zu: ein
PULL-Set **oder** ein Set mit `summary.nle.added + updated > 0`. Die History im Plugin benennt Sets
mit beiden Seiten als „Resolve ⇄ PostPin“.

### Verworfene Alternativen

- **Zwei Aktionen hintereinander** (erst Push, dann neuer Pull-Plan, dann Pull): Das bedeutet zwei
  NLE-Reads, zwei History-Einträge und zwei Undos. Ändert sich zwischen den Schritten etwas, wird der
  zweite Teil anders als in der Vorschau.
- **Neue Server-Action `SYNC`**: Die bräuchte Prisma-Enum, Migration und eine neue API-Version, und
  das Plugin muss exakt zur Server-Version passen. Der Mehrwert wäre nur ein Label, das sich auch aus
  der Summary ableiten lässt.
- **Eigene, neue Sync-Logik für Lanes**: Die Regeln würden doppelt gepflegt und könnten
  auseinanderlaufen.

## 3. UI-Aufbau

- **`MainScreen.svelte`** behält Zustand und Logik und verliert das Layout. Es rendert:
  - **Kopf:**
    - PostPin-Logo (öffnet die Web-App);
    - Programmzeile (`HostLine`): Logo, Statuspunkt, Programm · Timeline;
    - ⟲ History;
    - Update- und Worker-Button über den `toolbar`-Snippet;
    - Globe (⊕) zum Öffnen der Web-App;
    - ⋯ (History…, Settings…, Log out).
  - **Tabs**, darunter der Inhalt des aktiven Tabs.
- **Neue Komponenten:** `UploadTab.svelte`, `MarkersTab.svelte` (Lanes), `MarkerLanes.svelte`,
  `MiniTimeline.svelte`, `HostDetails.svelte` (ersetzt `HostNode`).
- **Weiterverwendet:** `Destination`, `DestinationSelectionModal`, `ProgressBars`,
  `RenderToDiskModal`, `MarkerHistoryModal`, `FileUploads`, `MarkerHeads`.
- **Entfällt:** `SyncPreviewModal`, `FlowArrow`, `MarkerSyncButton`, `HostNode`. Die Filter-Chips
  aus `SyncPreviewModal` wandern in die Lanes.
- **Render & Upload:**
  - Feld „To“: `Destination` mit Picker und ↗.
  - Feld „Name“.
  - „Also render to disk“ als Zeile, öffnet `RenderToDiskModal`.
  - Unten fest der Button. Während des Renders steht dort stattdessen `ProgressBars` mit dem
    aktuellen Schritt.
  - Erfolg und Fehler stehen als Meldungen im Tab. Den Toast gibt es weiter für kurze Meldungen.
- **PostPin Desktop:** Die Programmzeile öffnet ein Menü mit den Programmen (`programs`-Snippet,
  Einträge aus `HostPicker`) und als letztem Eintrag „Timeline & markers…“ für die Programmdetails.
  Während eines Renders oder einer Marker-Aktion ist der Wechsel gesperrt. Der Tab „Upload files“
  zeigt `FileUploads`.
- **Schmale Panels** (Premiere, 340 px): Die Lanes behalten die Spalten
  `1fr | Pfeile | 1fr`, aber die Zellen werden kompakt: Timecode und Name in je einer Zeile, Notizen
  gekürzt. Die Bahnköpfe brechen um.
- **Guides:** Es gibt neue `data-guide`-Anker:
  - `sync-to-nle/upload-to`, `sync-to-nle/render-upload`, `sync-to-nle/render-to-disk`;
  - `sync-to-nle/markers-tab`, `sync-to-nle/exchange-with` (Export-Auswahl in der PostPin-Bahn),
    `sync-to-nle/send-all`, `sync-to-nle/get-all`, `sync-to-nle/apply`;
  - `sync-to-nle/history`, `sync-to-nle/program`.

  Die Anker `to-postpin` und `to-program` entfallen, an ihre Stelle treten Send all und Get all mit
  Apply.

## 4. Phasen

1. **Tab-Gerüst.**
   - Kopf, Tabs, Upload-Tab, Programmdetails, History-Einstieg, Desktop-Tab.
   - Der Markers-Tab zeigt übergangsweise die heutigen zwei Sync-Buttons mit `SyncPreviewModal`,
     damit das Panel zwischen den Phasen benutzbar bleibt.
   - Prüfen in der Preview (Resolve, Premiere, Pro Tools).
2. **Sync-Logik.**
   - Die `classify…`- und `select…`-Funktionen abspalten, die bestehenden Tests bleiben grün.
   - `planLanes` und `applyLanes` mit eigenen Tests in `tests/lanes.test.ts`, mit den Fakes aus
     `tests/fakes.ts`. Zu testen sind:
     - Zustände und Moves pro Listentyp;
     - Konflikt;
     - Massenaktionen mit Filter;
     - Apply in beide Richtungen mit einem Set und beiden Summaries;
     - die Prüfung auf veraltete Daten;
     - Done heraus;
     - Teilfehler;
     - Undo über `restoreFromHistory`.
3. **Lanes-UI.**
   - Lanes, Pfeile, Vormerken mit Zielvorschau, Leiste mit Discard und Apply.
   - Massenaktionen, ⋯-Menü „Match“, Filter, Mini-Timeline, Undo unter der Meldung.
   - `SyncPreviewModal` entfernen.
   - `preview/demo.ts` so erweitern, dass jeder Zustand vorkommt.
4. **Guides und Screenshots.**
   - Die Anker anpassen, `screenshots` laufen lassen.
   - `PluginPanelShot.svelte`, `SyncToNleTutorial.svelte`, `guides.remote.ts` (Erkennung siehe
     oben) und `docs/guides/tutorials/sync-to-nle.md` anpassen.
   - `check`, `test` und Lint laufen lassen, ein Changeset anlegen.

## 5. Docs (Repo PostPin-io/docs), was sich ändert

- `docs/plugins/index.md`, große Teile:
  - „Upload to“ und „Exchange markers with“ werden zum Upload-Tab mit „To“ und zur Export-Auswahl
    in der Lanes-Bahn.
  - „Render & Upload →“.
  - Der Abschnitt „The preview“ mit „Add & update“, „Match“ und Filter wird zum Abschnitt über die
    Lanes.
  - „History“ (jetzt ⟲ im Kopf, ⋯ und der Link im Markers-Tab, dazu Undo unter der Meldung).
  - „Clear all markers“ (jetzt in den Programmdetails).
- `docs/plugins/premiere.md`, `resolve.md`, `desktop.md` und die übrigen Programmseiten: alle
  Erwähnungen der „host card“, des Panels und der Screenshots.
- `screenshots/plugin.ts` im Docs-Repo klickt heute auf „Choose export“, „Render to disk settings“,
  „Sync markers from … to PostPin“ und den Apply-Button im Vorschau-Modal. Diese Klicks müssen auf
  Tabs, „Send all →“ / „← Get all“ und Apply umgestellt werden. Die Screenshots
  `resolve-sync-preview.png` und `resolve-marker-history.png` bekommen neue Motive.
