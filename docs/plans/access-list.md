# Access-Liste pro Projekt und Timeline

Neustart nach der People-Sidebar (zu verwirrend, Stand im Stash „people-sidebar (alter Ansatz, vor
Neustart)“). Übernommen wird nur die Farbe pro Account (`src/lib/user-color.ts`).

## Entscheidungen

1. **„Access“ ersetzt „Invitations“** im Dropdown von Projekten (Dashboard) und Timelines
   (Projektseite). Der Dialog mit den Tabs Add people / Invite links / Access entfällt.
   Einladungslinks gehören nicht in den Dialog (nach dem ersten Test geändert).
2. **Dialog**, auf dem Handy als Sheet von unten (wie `SharingSetupModal` heute). Öffnen darf, wer
   heute `canShare` hat.
3. **Alle mit Zugriff stehen drin**, mit Herkunft: Owner/Admin (Org-Rolle), „via project“ (bei
   Timelines), sonst direkt hier freigegeben.
4. **Jede Liste gibt nur ihr Element frei**: die Projekt-Liste das ganze Projekt, die
   Timeline-Liste nur die Timeline. Die Projekt-Liste zeigt zusätzlich, wer nur einzelne
   Timelines sieht („2 of 5 timelines“), ohne Entfernen dort.
5. **Ein Suchfeld oben** filtert beide Listen: „People with access“ und darunter „Add people“
   (alle anderen in der Org, je mit „Add“). Eine unbekannte E-Mail wird eingeladen (tritt der Org
   bei, bekommt direkt Zugriff hier). Offene Einladungen stehen in der oberen Liste (erneut senden,
   zurückziehen).
6. **Zugriff ist ja/nein**, keine Rolle pro Element, keine DB-Änderung. Neben dem Namen steht die
   Org-Rolle; beim Einladen per Mail ein Rollen-Dropdown (Reviewer vorausgewählt).
7. **Entfernen nur, was hier vergeben wurde.** Sonst steht die Herkunft da; „via project“ öffnet
   die Access-Liste des Projekts. Owner/Admin ohne Link (Mitglieder-Seite).
8. **Farbe überall, wo Personen stehen**: Access-Liste, Marker, Kommentare, Header-Avatar,
   Mitglieder-Seite. Eine gemeinsame Initialen-Komponente auf `userColor(userHue(id))`.
9. **Organisation**: keine Access-Liste, die Mitglieder-Seite reicht (Einladen und Org-Link dort).
   **Exporte**: Gäste-Share-Links bleiben getrennt mit eigenem Eintrag und Dialog.

## Exporte (nachgezogen)

10. **Zugriff auf einen einzelnen Export** (eine Version einer Timeline), über denselben
    Access-Dialog („Access“ im Export-Menü und in den Breadcrumbs). Gilt nur für genau diese
    Version, nicht für spätere.
11. **Sichtbar ist der Weg dorthin**: Projekt und Timeline erscheinen in Dashboard, Projektseite
    und Breadcrumbs, in der Timeline nur die freigegebenen Exporte. Die Plugin-API bleibt strikt
    (keine Timeline über einen Export-Grant).
12. **Die Org-Rolle gilt, beschränkt auf den Export**: Member dürfen dort umbenennen, Share-Links
    anlegen und andere hinzufügen; nicht hochladen oder Plugins nutzen (Timeline-Ebene).
13. **Einladen per E-Mail geht auch auf einen Export** (`invitation.exportId`). Einladungslinks
    gibt es dort nicht.
14. Die Liste „No access yet“ steht in einem gestrichelten Rahmen, die Leute darin blass mit grauem
    Avatar, bis sie hinzugefügt sind.

## Eingeladene, die noch nicht beigetreten sind

15. **Eine offene Einladung pro Person und Org**, mit einer Liste von Zugriffen
    (`invitation_grant`): Projekte, Timelines, Exporte. Erneut einladen, auch von woanders, fügt den
    Zugriff hinzu und schickt die Mail erneut. Beim Annehmen werden alle zu Member-Grants.
16. **„Add“ bei Pending-Leuten** gibt ihnen den Zugriff still dazu, ohne neue Mail. Sie stehen in
    beiden Listen wie Mitglieder, mit Mail-Icon und „Invited“ bzw. „Invitation expired“ (abgelaufene
    bleiben sichtbar, „Resend“ verlängert).
17. Eine Einladung gehört zu dem, wofür sie zuerst verschickt wurde (ihr ältester Zugriff):
    dort wird Verwalten geprüft (Resend, Revoke). Weitere Zugriffe nimmt zurück, wer sie gegeben hat
    (wie bei Grants). Ist der letzte Zugriff weg (entfernt, oder Projekt/Timeline/Export gelöscht),
    bricht ein Trigger die Einladung ab, außer sie ging an die ganze Org (`toOrganization`).

## Knopf an Cards und Tabellen

18. **Jede Card und Tabellenzeile** (Projekte, Timelines, Exporte) hat einen eigenen Knopf zur
    Access-Liste: die ersten drei Personen überlappend, dann „+N“ für den Rest. Nur wer die Liste
    öffnen darf (`canShare`), sieht ihn; in Tabellen eine Spalte „Access“, auf Cards unten links.
    Zuerst steht, wer hier Zugriff bekommen hat, Owner und Admins danach (sonst wären es überall
    dieselben Gesichter); Einladungen mit Mail-Icon nach den Mitgliedern. Die Zahl zählt alle in
    „People with access“.

## Umsetzung

- `AccessDialog.svelte` (beide Listen, Pending) mit dem Suchfeld `AddPeople.svelte`; Daten aus
  `getTargetAccess` (`grants.remote.ts`, Herkunft per `accessAt` in `src/lib/access.ts`) und
  `getTargetInvitations`. Geöffnet aus dem Dropdown (Dashboard, Projektseite) und dem Knopf in
  den Breadcrumbs. „via project“ wechselt im selben Dialog auf das Projekt.
- Kopf des Dialogs: Breadcrumbs bis dorthin, wo er geöffnet wurde (Projekt › Timeline › Export).
  Die Ebene, deren Liste gerade zu sehen ist, ist hervorgehoben und mit ihrem Typ benannt
  („Project Claude Werbung“); die anderen wechseln auf ihre Liste, wenn man sie verwalten darf
  (`getSharingTarget` liefert `path` mit `canGrant` je Ebene). So bleibt nach „via project“ der
  Weg zurück zur Timeline sichtbar. Darunter eine Zeile, was Zugriff auf dieser Ebene mit
  einschließt (Projekt: alle Timelines und Exporte, Timeline: alle Exporte, jeweils auch spätere;
  Export: nur dieser).
- Exporte: `member_grant.exportId` und `invitation.exportId` (Migration `export_grants`),
  `createGrant` hält Grants minimal (Projekt ersetzt Timeline- und Export-Grants darin, Timeline
  ersetzt Export-Grants). `authorize(…, { throughExports: true })` nur in der Navigation,
  `visibleProjects`/`visibleTimelines` für die Listen der App. Gäste-Share-Links:
  `ShareLinksDialog.svelte`. Der Knopf neben dem Org-Namen im Header führt jetzt zur
  Mitglieder-Seite.
- Farbe: `src/lib/components/user/Avatar.svelte` und `UserInitials.svelte`; Marker und Antworten
  bekommen `hue` vom Server (Gäste sehen die Farbe, nicht die User-ID).
- Knopf: `AccessStack.svelte`, Daten aus `accessPreviews` (`src/lib/server/access-preview.ts`)
  in `getProjects`, `getTimelines` und `getExportList`, einmal pro Seite geladen. Der Dialog ruft
  nach jeder Änderung `refreshAll()`, damit die Gesichter dahinter mitziehen.
