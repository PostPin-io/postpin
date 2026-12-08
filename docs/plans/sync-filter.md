# Plan: Filter beim Marker-Sync

Status: umgesetzt (v1) · 2026-12-02

**Entscheidungen:** Nur Version 1 (Kategorie + Status). Die UI sitzt im Vorschau-Dialog
(Variante A). Kein gespeicherter Filter pro Timeline, der Filter gilt bis zum Schließen des
Plugins. „Match“ bleibt mit Filter erlaubt und wirkt nur innerhalb des Filters.

Ziel: Beim Synchronisieren (Programm → PostPin und PostPin → Programm) soll man einschränken
können, welche Marker übertragen werden. Zum Beispiel: „Nur Marker der Kategorie VFX“ oder
„Nur offene Marker“.

## 1. Ausgangslage (wie der Sync heute läuft)

Alles liegt in `packages/plugin-core/src/sync.ts` und gilt damit für alle Plugins (Resolve, Premiere,
After Effects, PostPin Desktop mit Pro Tools, REAPER, Baselight, …). Die Adapter wissen nichts
vom Sync-Ablauf, sie lesen und schreiben nur Marker (`NleBridge`).

Ablauf:

1. **plan** (`planPush` / `planPull`): lädt beide Seiten (`load`), paart NLE- und PostPin-Marker
   (`pairMarkers`) und ordnet jeden Marker über den gemeinsamen `syncHash` einer Liste zu
   (`create`/`add`, `update`, `link`, `keptIn…`, `deletedIn…`).
2. **preview** (`previewPush` / `previewPull`): macht daraus `DiffRow`s. Der Dialog
   `SyncPreviewModal.svelte` zeigt sie an, der Nutzer wählt den Modus („Add & update“ / „Match“)
   und einzelne Zeilen.
3. **apply** (`applyPush` / `applyPull`): Backup (Marker-Set), schreibt nur die gewählten Zeilen
   (`SyncChoices.selected`, Keys wie `new:3`), setzt die Links und den neuen `syncHash`.

Was ein Marker auf beiden Seiten „ist“, steht in `SyncState` (`syncHash.ts`): Name, Beschreibung,
Frame, Länge, **Kategoriename** und **erledigt (resolved)**. Kategorie und Status sind also auf
beiden Seiten schon bekannt, ohne neue API.

## 2. Umfang

### Version 1 (empfohlen)

- **Kategorie**: eine oder mehrere Kategorien auswählen (Mehrfachauswahl).
- **Status**: alle / nur offene / nur erledigte.

Beides steckt bereits in `SyncState`, rein clientseitig in `plugin-core` umsetzbar, **ohne Server-
und API-Änderung** und damit ohne API-Versionssprung (`VersionMismatch`). Alte Plugins laufen
unverändert weiter.

### Später (bewusst nicht in v1)

| Filter                                    | Warum später                                                                                                                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Autor / Gast                              | `MarkerWithResponses` hat nur `authorId` / `guestId`, keine Namen. Braucht einen Lookup der Projekt-Mitglieder und Gäste. NLE-Marker haben keinen Autor, beim Push nur über den gepaarten PostPin-Marker filterbar. |
| Zeitbereich (In/Out, Auswahl)             | Die `NleBridge` kennt keine In/Out-Punkte. Bräuchte eine neue Bridge-Methode in jedem Adapter (Resolve, Premiere, AE, Pro Tools, REAPER, Baselight, Craft …).                                                       |
| Hat Antworten / Freitextsuche             | Möglich, aber geringer Nutzen für v1.                                                                                                                                                                               |
| Filter fürs „Delete all“ (`clearMarkers`) | Eigenes Feature, siehe Problemstelle 9.                                                                                                                                                                             |

## 3. Kernentscheidung: Wo wird gefiltert?

### Empfehlung: nach dem Paaren, vor bzw. in der Vorschau

**Nicht** die Eingangslisten in `load()` filtern. Das ist die größte Falle des ganzen Features:

> Wird ein NLE-Marker vor `pairMarkers` herausgefiltert, findet sein PostPin-Gegenstück keinen
> Partner mehr. Beim Push landet es dann in `deletedInNle`, beim Pull in `add` („neu“). Ein
> „Match“ würde also Marker **löschen** bzw. **doppelt anlegen**, nur weil sie nicht im Filter waren.

Deshalb:

1. `load` + `pairMarkers` + Einordnung laufen immer über **alle** Marker (wie heute).
2. Erst danach wird jeder Plan-Eintrag gegen den Filter (`SyncScope`) geprüft.
3. Was außerhalb liegt, wird weder geschrieben, gelinkt, gelöscht noch wiederhergestellt und
   zählt nicht in den Warnungen mit. Sein `syncHash` bleibt unverändert, ein späterer Sync ohne
   Filter funktioniert also ganz normal weiter (der gemeinsame Stand bleibt korrekt).

### Wo sitzt die UI?

Im Vorschau-Dialog (`SyncPreviewModal`): Kategorie-Chips und Status-Umschalter oben im Dialog.
Der Plan ist schon vollständig geladen, der Filter blendet nur Zeilen ein und aus; die Liste
aktualisiert sich live. Kein zusätzlicher Klick vor dem Sync, man sieht sofort, was der Filter
bewirkt, und er kann nie unbemerkt im Hintergrund aktiv sein. Der zuletzt gewählte Filter wird
während der Sitzung gemerkt (wie `lastMode`).

Der Dialog erscheint nur, wenn es Änderungen gibt (`previewHasChanges`). Das passt: ohne
Änderungen gibt es nichts zu filtern.

## 4. Technischer Entwurf

### 4.1 Datentyp

In `sync.ts`:

```ts
export interface SyncScope {
	/** Kategorienamen (ohne Groß/Kleinschreibung), null = alle */
	categories: ReadonlySet<string> | null;
	/** null = alle */
	status: "open" | "resolved" | null;
}
export const ALL_MARKERS: SyncScope = { categories: null, status: null };
```

Kategorien über den **Namen** (lowercase) statt der ID, weil NLE-Marker beim Push in Kategorien
landen können, die es in PostPin noch gar nicht gibt (Tag `#NeueKategorie` oder Farbkategorie
„Resolve Blue“, die `categoryResolver` erst beim Apply anlegt). So vergleicht auch schon
`syncHash`/`findCategory`.

### 4.2 Welche Seite zählt? (Regel „eine von beiden Seiten“)

Ein gepaarter Marker hat zwei Zustände (NLE und PostPin). Ist der Filter „VFX“ und der Marker
wurde im Programm von VFX auf Sound umgestellt, muss die Änderung trotzdem ankommen, sonst bleibt
er in PostPin für immer auf VFX hängen.

Regel: **Ein Marker ist im Filter, wenn der Zustand auf mindestens einer Seite passt** (für
Status genauso: im Programm `#Done` getippt, in PostPin noch offen → bei „nur offene“ dabei,
damit das Schließen ankommt).

Für Einträge mit nur einer Seite:

| Plan-Liste                          | geprüfter Zustand                                      |
| ----------------------------------- | ------------------------------------------------------ |
| Push `create`, `deletedInPostPin`   | `nleState`                                             |
| Push `deletedInNle`                 | `serverState`                                          |
| Pull `add`, `deletedInNle`          | `serverState`                                          |
| Pull `deletedInPostPin`             | `nleState` (das `DeletedMarker` kennt keine Kategorie) |
| `update`, `link`, `keptIn…` (Paare) | beide, Treffer auf einer Seite reicht                  |

Im Vorschau-Dialog bekommt eine Zeile, die nur über die andere Seite in den Filter fällt, den
schon vorhandenen Änderungstext „Category: VFX → Sound“, damit klar ist, warum sie auftaucht.

### 4.3 Änderungen in `sync.ts`

- `DiffRow.sides: ScopeSide[]` (Kategorie und Status je Seite, die den Marker hat);
  `previewPush`/`previewPull` füllen das. `SyncPreview.categoryColors` für die Chips.
- `inScope(row, scope)` als reine Funktion, exportiert und getestet.
- `selectionFor(preview, mode, scope)` liefert nur Zeilen im Filter.
- `SyncChoices` um `scope?: SyncScope` erweitern. `applyPush`/`applyPull` filtern damit
  **zusätzlich** `plan.link` und die Warnungs-Listen (`keptIn…`, `deletedIn…`). Heute werden Links
  unabhängig von `selected` immer geschrieben; das ist zwar inhaltlich harmlos (nur `nleId` und
  Basis-Hash), aber „Filter = nichts außerhalb anfassen“ ist leichter zu erklären und zu testen.
- Report: Info in der Erfolgsmeldung, keine Warnung („… 12 left out by the filter.“), nur wenn
  der Filter etwas ausgeblendet hat, das Arbeit gewesen wäre. Der Filter ist bewusst gewählt.
- `previewHasChanges` bleibt auf dem ungefilterten Stand (sonst erscheint der Dialog nicht, obwohl
  man den Filter umstellen könnte).

### 4.4 UI (`SyncPreviewModal.svelte`)

- Oberhalb der Liste: Kategorie-Chips (Farbe aus der PostPin-Kategorie bzw. Host-Palette, Name)
  mit Anzahl der betroffenen Zeilen, dazu „Alle“. Darunter oder daneben: Status „Alle · Offen ·
  Erledigt“.
- Angeboten werden nur Kategorien, die in der aktuellen Vorschau vorkommen (beide Seiten), keine
  leeren Chips. Neue, noch nicht existierende Kategorien (Push) mit Hinweis „neu“.
- Spalten-Zähler „Added / changed (n)“, „Deleted (n)“ und der Apply-Button zählen nur Sichtbares.
- Die Auswahl gilt für alle Zeilen, angewendet wird nur der sichtbare Teil (Auswahl ∩ Filter).
  So gehen Klicks beim Umstellen des Filters nicht verloren, und ausgeblendete Zeilen werden
  **nie** angewendet. `apply…` prüft das mit `scope` ein zweites Mal.
- „Match“-Text anpassen: „… wird innerhalb des Filters genau wie …“.
- Filter wie `lastMode` modulweit merken; „All“ setzt ihn mit einem Klick zurück.
- Platz: der Dialog ist `max-w-md` und läuft in kleinen UXP-Panels. Viele Kategorien → Chips
  umbrechen lassen oder ab ~6 Kategorien ein Dropdown mit Checkboxen.

## 5. Mögliche Problemstellen

1. **Filtern vor dem Paaren** (siehe Abschnitt 3): führt zu falschen Löschungen und Duplikaten.
   Muss durch Tests abgesichert werden (Push und Pull, jeweils „Match“ mit Filter: Marker
   außerhalb bleiben auf beiden Seiten unangetastet).
2. **Kategoriewechsel über die Filtergrenze**: ohne die „eine von beiden Seiten“-Regel bleiben
   umgestellte Marker auf der alten Kategorie hängen. Mit der Regel taucht im Filter „VFX“ ein
   Marker auf, der danach „Sound“ ist. Das muss die Vorschau erklären.
3. **„Match“ mit Filter klingt nach „Ziel wird genau wie Quelle“**, löscht aber nur innerhalb des
   Filters. Wortlaut im Dialog, im Report und in den Guides muss das klar sagen.
4. **Kategorie eines NLE-Markers ist abgeleitet**: aus dem `#Tag` (nur erkannt, wenn bekannter
   Name oder Leerzeile danach, `parseCategoryTag`) oder aus der Farbe („Resolve Blue“, „Pro Tools
   Red“). Ein Marker mit Tippfehler im Tag oder ohne Tag landet in einer Farbkategorie und fällt
   so unerwartet aus dem Filter. Die Chips müssen genau die abgeleiteten Namen zeigen, damit man
   das sieht.
5. **Umbenannte / gelöschte Kategorien**: Ein gemerkter Filter auf „VFX“ greift nach dem
   Umbenennen in „Visual FX“ nicht mehr. Da der Filter nur während der Sitzung gemerkt wird,
   unkritisch: gemerkte Kategorien, die in der Vorschau fehlen, erscheinen als Chip mit (0) und
   lassen sich abwählen.
   Außerdem: In PostPin umbenannte Kategorie, NLE hat noch das alte `#Tag` → beim Push neue
   Kategorie mit altem Namen. Das ist heute schon so und kein Filter-Problem, wird mit Filter aber
   sichtbarer.
6. **Links für Marker außerhalb des Filters**: `apply…` schreibt `plan.link` heute ohne Auswahl.
   Entweder bewusst mit filtern (Empfehlung) oder dokumentieren, dass Links (nur `nleId` und
   Basis-Hash) auch außerhalb erneuert werden.
7. **Gemerkter Filter beim nächsten Sync**: Der Filter bleibt in der Sitzung aktiv. Damit das
   nicht überrascht, zeigt der Dialog ihn sichtbar an und der Bericht nennt, wie viele Marker
   außerhalb lagen.
8. **Warnungen und Zähler**: `pushReport`/`pullReport` zählen `keptIn…`/`deletedIn…` heute über
   den ganzen Plan. Ohne Anpassung meldet ein gefilterter Sync Warnungen zu Markern, die der Nutzer
   bewusst ausgeschlossen hat.
9. **Backup und Verlauf**: Das Marker-Set sichert weiterhin **alle** NLE-Marker (`toSnapshot(plan.
nleMarkers)`), das ist gewollt (Rückgängig stellt den vollen Stand her). Der Verlauf
   (`MarkerHistoryModal`) zeigt aber nicht, dass gefiltert wurde. Den Filter im Marker-Set zu
   speichern (z. B. im `summary`) wäre eine **API-Änderung** → Swagger neu erzeugen, API-Version,
   alte Plugins → nicht in v1.
   „Delete all“ (`clearMarkers`) bleibt ungefiltert und löscht wirklich alles; nicht verwechseln.
10. **Index-basierte Row-Keys** (`new:3`): bleiben stabil, weil der Filter nur ausblendet und den
    Plan nicht neu aufbaut. Würde man stattdessen den Plan pro Filter neu rechnen, verschieben sich
    die Indizes und die Auswahl zeigt auf falsche Marker. Also: Plan einmal, Filter nur darüber.
11. **Leeres Ergebnis**: Filter blendet alles aus → Apply-Button deaktiviert, Text „Keine
    Änderungen in diesem Filter“ statt leerer Liste.
12. **Groß-/Kleinschreibung und reservierte Namen**: Kategorien werden ohne Case verglichen,
    „Done“ ist kein Kategoriename (`isReservedCategoryName`). Filter muss dieselben Regeln nutzen
    (`findCategory`), nicht eigene.
13. **Markers ohne Kategorie**: `serverState` liefert `""`, wenn die Kategorie-ID nicht gefunden
    wird. Eigenen Chip „Ohne Kategorie“ oder im Filter immer dabei, aber nicht still verschlucken.
14. **Status-Filter beim Push**: `resolved` kommt im NLE nur aus `#Done` im Kommentar. Kürzt ein
    Programm den Kommentar oder löscht jemand das Tag versehentlich, gilt der Marker als offen.
    Heute schon so, mit Filter aber relevanter. Pro Adapter prüfen, ob das Tag sicher hin- und
    zurückkommt.

## 6. Tests

`packages/plugin-core/tests/sync.test.ts` (mit `fakes.ts`) erweitern:

- Push/Pull mit Kategorie-Filter, „Add & update“ und „Match“: nur Marker im Filter werden
  geschrieben/gelöscht, Marker außerhalb haben danach unveränderten `syncHash` und `nleId`.
- Kategoriewechsel VFX → Sound im NLE, Filter VFX: Update kommt an.
- Status-Filter „offen“, Marker im NLE mit `#Done` geschlossen: wird in PostPin geschlossen.
- Filtern ändert keine Row-Keys; ausgeblendete Keys in `selected` werden ignoriert (Apply mit
  `scope` als zweite Absicherung).
- Report: keine Warnungen zu Markern außerhalb des Filters, Hinweis in der Meldung vorhanden.
- Danach ungefilterter Sync: verhält sich wie ohne vorherigen Filter.

UI: `plugin-core/preview/demo.ts` um Kategorien in der Vorschau erweitern, damit der Dialog im
Preview-Server und für die Screenshots (`scripts/screenshots.mjs`) testbar ist.

## 7. Was außerhalb von `plugin-core` mitgezogen werden muss

- **Changesets** für alle Plugin-Pakete, die `plugin-core` bündeln (Resolve, Premiere, After
  Effects, Desktop), damit Release-Notes und Versionen stimmen.
- **Guide-Spec** `docs/guides/tutorials/sync-to-nle.md`: Vorschau-Dialog und „Match“-Wortlaut.
  Ggf. neuer Screenshot in `SyncToNleTutorial.svelte` (`SHOTS`), falls der Dialog gezeigt wird.
- **Docs-Repo** (PostPin-io/docs): Abschnitt zum Sync-Dialog bzw. Plugin-Seiten.
- Keine Änderung an Server, API-Client, Swagger oder Adaptern in v1.

## 8. Reihenfolge

1. `SyncScope`, `inScope`, erweiterte `DiffRow`, gefilterte `selectionFor` + Tests (reine Logik).
2. `apply…` mit `scope` (Links, Warnungen, Report-Hinweis) + Tests.
3. Filter-UI im `SyncPreviewModal`, Merken in der Sitzung, Demo/Preview.
4. In Resolve, Premiere und PostPin Desktop (Pro Tools/REAPER) von Hand durchspielen,
   inkl. Farbkategorien und `#Done`.
5. Guide-Spec, Changesets, Docs.
