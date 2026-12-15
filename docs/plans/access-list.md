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

## Eine Liste „People“ (überarbeitet)

Ersetzt 3–5, 14, 16 und die Zählweise in 18, wo sie sich widersprechen.

19. **Eine Liste unter dem Suchfeld**, ohne Zwischenüberschriften: zuerst wer das ganze Objekt
    öffnen kann (Owner, Admins, dann nach Rolle und Name), dann wer nur einzelne Inhalte darin
    sieht, dann Einladungen. Rechts die hier wirksame Rolle; geerbter Zugriff zeigt „via <Ursprung>“
    unter dem Namen, verlinkt im selben Dialog, wenn man dort verwalten darf, und ist hier
    schreibgeschützt.
20. **Teilzugriff** zeigt rechts nur „N items ›“ (Zahl der expliziten Freigabeorte), keine Rolle.
    Ein Klick klappt die Zeile auf: pro Freigabe relativer Pfad, Icon, Rolle des Grants; der Pfad
    öffnet die Access-Liste des Ziels im selben Dialog (die Suche hält die Person sichtbar). Mehrere
    Personen können gleichzeitig offen sein; der Name bleibt beim Scrollen sichtbar (sticky).
    Darunter „Give project/timeline access“ (mit Hinweis, dass es die Einzelzugriffe ersetzt und
    Künftiges umfasst) und „Remove access to all N items“ (nur wenn alle entfernt werden dürfen),
    beide mit Bestätigung. Wer alle heutigen Timelines einzeln hat, bleibt Teilzugriff.
21. **Kein „No access yet“ mehr.** Das Suchfeld („Search people or invite by email“, Personen-Plus,
    Pfeil) öffnet schon beim Fokus eine scrollbare Auswahl aller, die hinzugefügt werden können
    (auch Einladungen für andere Bereiche), mit Rolle und „Add“. Wer schon Teilzugriff hat, steht
    nur in „People“. Enter fügt nur einen eindeutigen Vorschlag hinzu, und nur wenn in „People“
    nichts passt (`access-search.ts`). Eine neue Adresse bietet „Send invite“, bekannte Adressen
    nie. Escape schließt zuerst die Auswahl, dann die Bestätigung, dann den Dialog.
22. **Rollen pro Grant** (Manager, Editor, Reviewer, Viewer), in der DB (`member_grant.role`,
    `invitation_grant.role`, Migration `grant_roles`) und in `authorize()`: innerhalb eines Grants
    darf man, was Org-Rolle **und** Grant-Rolle erlauben (`can()` mit `grant`, Matrizen
    `grantRoles` in `roles.ts`). Die Org-Rolle bleibt die Obergrenze: Org-Reviewer bekommen nur
    Reviewer oder Viewer (`grantRolesFor`), ein zu hoher Grant zählt nur bis dorthin
    (`effectiveGrantRole`, im Dialog mit Hinweis). Manager = bisheriger Member, Editor = Member
    ohne Leute/Einladungen/Invite-Links, Reviewer = bisheriger Reviewer, Viewer = nur lesen.
    Bestehende Grants: Member → Manager, Reviewer → Reviewer (nichts ändert sich). Wer ein Projekt
    anlegt, wird Manager; Invite-Links geben die Rolle des Links. Im Dialog vorausgewählt: Editor
    (Org-Member) bzw. Reviewer. Ändern (`setGrantRole`) darf, wer den Grant auch entfernen darf.
    Einladungen tragen weiter eine Org-Rolle (Manager/Editor → Member, Reviewer/Viewer → Reviewer)
    und die Grant-Rolle bis zur Annahme. Lose Zugriffe (Kategorien über einen Timeline-Grant)
    nehmen die höchste Rolle im Projekt.
23. **Knopf an Cards**: Gesichter und „+N“ zählen nur Mitglieder mit Zugriff auf das ganze Objekt;
    Teilzugriff und Einladungen stehen nur in der Liste, nicht am Knopf.

## Org-Rollen und Grant-Rollen getrennt

Ersetzt in 22 die Obergrenze durch die Org-Rolle und die Einladungs-Rollen.

24. **Org-Rollen: Owner, Admin, Member** (`OrgRole`, vorher `Role`; Migration `org_roles`). Die
    Org-Rolle sagt nur, was jemand in der Organisation ist; was ein Member in einem Projekt, einer
    Timeline oder einem Export darf, sagt allein die Grant-Rolle. Die Org-Rolle Reviewer entfällt
    (sie war neben der Grant-Rolle Reviewer doppelt und verwirrend), ebenso die Obergrenze
    (`maxGrantRole`, `grantRolesFor`, `effectiveGrantRole`): jede Grant-Rolle für jeden.
25. **Schalter „Can create projects“** (`member.canCreateProjects`, `invitation.canCreateProjects`)
    statt einer eigenen Rolle für Externe: das Einzige, was ohne Grant geht (`withoutGrant`), ist
    ein Projekt anlegen. Owner und Admins dürfen es immer und haben keinen Schalter. An für alle,
    die der Organisation selbst beitreten (Einladung in die Org, standardmäßig an; Org-Link), aus
    für alle, die in ein Projekt, eine Timeline oder einen Export eingeladen werden. Erneutes
    Beitreten schaltet ihn nur an, nie aus. Ändern darf, wer die Rolle ändern darf (Admins).
26. **Plugins** (`plugin.use`) hängen am Grant: Editor und Manager dürfen, Reviewer und Viewer nicht
    (`pluginAllowed`, `apiAuthorize`); ohne Grant (Projekt anlegen, Liste der Projekte) wer Projekte
    anlegen darf. Anmelden eines Plugins: wer irgendwo darf (`mayUsePluginsIn`,
    `userMayUsePlugins`). Speicher im Profil: dieselben Orgs.
27. **Migration:** Org-Reviewer werden Member ohne „Can create projects“, ihre Manager- und
    Editor-Grants werden Reviewer (das, was die Obergrenze ihnen ließ); offene Einladungen ebenso.
    Invite-Links in Projekte und Timelines tragen die Grant-Rolle (`invite_link.grantRole`:
    Member-Link → Manager, Reviewer-Link → Reviewer), Reviewer-Links in die Org selbst entfallen.
    Niemand bekommt oder verliert ein Recht.
28. **Mitgliederseite:** Rolle als Menü wie im Access-Dialog (`OrgRoleMenu.svelte` auf
    `RoleMenu.svelte`, das auch `GrantRoleMenu` nutzt): Rollen mit einer Zeile Erklärung. „Can
    create projects“ steht nicht im Menü, sondern in einer eigenen Spalte daneben
    (`CreateProjectsToggle.svelte`: Schalter für Member, „Always“ für Owner und Admins); bei offenen
    Einladungen ebenso, im Einladungsformular als Schalter neben der Rolle, solange sie Member ist.
    Offene Einladungen sieht ein Member nur in Projekten, in denen er Manager ist.
29. **Im Access-Dialog** vorausgewählt: Editor für alle, die Projekte anlegen dürfen (das Team),
    sonst Reviewer (`suggestedGrantRole`). Per Mail Eingeladene treten als Member ohne den Schalter
    bei.
30. **Guides:** `needs` neben `minRole` (`createProjects` für first-upload, `plugins` für die
    Installations-Tutorials und sync-to-nle), vom Server per `getGuideAbilities`; `minRole: null`
    (in den Guide-Dateien `everyone`) statt Reviewer.

## Zugriffe eines Mitglieds (Mitgliederseite)

31. **„Access“ in der Mitgliederzeile** öffnet eine Übersicht aller Freigaben dieser Person als
    Baum nach Projekt (Projekt › Timeline › Export, nach Name sortiert), nicht mehr als flache
    Pfadliste. Ist ein ganzes Projekt oder eine ganze Timeline freigegeben, steht dort „Whole
    project“/„Whole timeline“ mit der Rolle; sonst sind Projekt und Timeline nur blasser Weg
    dorthin, das Projekt mit „N items“. Namen führen zum Projekt, zur Timeline oder zum Export.
32. **Rolle ändern und Entfernen** per `GrantRoleMenu`, wo man den Grant verwalten darf (wie im
    Access-Dialog), sonst schreibgeschützt. Kopf mit Avatar, Org-Rolle und „Can create projects“,
    darunter „N places in M projects“ und die Rollen mit Anzahl. „Remove all access“ (mit
    Bestätigung) nur, wenn man alle entfernen darf. Ab 8 Projekten ein Suchfeld.
33. Wer kein Owner/Admin ist, sieht weiter nur Grants innerhalb dessen, was er selbst öffnen kann,
    ohne Hinweis auf weitere (verriete, dass es sie gibt). Offen: Zugriff von hier aus geben,
    dieselbe Übersicht für offene Einladungen.

## Zugriff nachträglich einschränken

Bisher ging Erweitern in einem Schritt („Give project access“), Einschränken nicht: Wer eine
Timeline im Projekt nicht sehen sollte, musste aus dem Projekt raus und jede andere Timeline
einzeln wieder bekommen. Zugriff bleibt rein positiv (keine Ausnahmen unter einem Grant, kein
„No access“): Einschränken teilt den Grant auf.

34. **„Limit to some timelines…“** (bzw. „…exports…“ auf einer Timeline) im Rollenmenü eines
    Grants auf das ganze Projekt oder die ganze Timeline, im Access-Dialog wie auf der
    Mitgliederseite. Es klappt eine Auswahl auf (`LimitGrant.svelte`): jede Timeline (nach Name)
    bzw. jeder Export (neueste zuerst) mit Häkchen und eigener Rolle, anfangs alle mit der Rolle des
    Grants. „Keep N of M“ ersetzt den Grant durch Grants auf die gewählten (`limitGrant`); mit
    Hinweis, dass später Hinzugefügtes dann zu bleibt. Danach steht die Person als Teilzugriff da,
    ihre Items aufgeklappt.
35. **Geerbter Zugriff ist im Dialog nicht mehr schreibgeschützt**, wo man den Grant oben ändern
    darf: das Rollenmenü von „via project“/„via timeline“ (mit Hinweis oben, dass die Rolle nur
    hier gilt) gibt diesem Ort eine andere Rolle, „Remove from this timeline“ nimmt ihn heraus
    (`exceptFromGrant`), beides mit Bestätigung. Der Grant oben wird in die Orte drumherum
    aufgeteilt, mit seiner Rolle: die anderen Timelines des Projekts, auf einem Export auch die
    anderen Exporte seiner Timeline (`rest` im Dialog: „they keep the other N items“). Bleibt nichts
    übrig, ist der Zugriff weg (eine Einladung, deren letzter Zugriff weg ist, bricht der Trigger ab).
36. **Recht wie Rolle ändern** (`setGrantRole`): Manager, was sie gegeben haben, Admins alles. Die
    neuen Grants behalten `createdById` des alten, wer ihn verwalten durfte, verwaltet sie weiter.
    Invite-Links und Einladungen, die die Person für Herausgenommenes verteilt hat, werden wie beim
    Entfernen widerrufen (`revokeInvitesOutsideGrants`).

Offen: Ein Manager-Grant zeigt im Access-Dialog alle Mitglieder der Org als Vorschläge, auch einem
Externen, der Manager ist.

## Umsetzung

- `AccessDialog.svelte` (Liste „People“) mit `AccessPerson.svelte` (eine Zeile, aufklappbar),
  `GrantRoleMenu.svelte` (Rolle ändern per `setGrantRole`, Entfernen) und dem Suchfeld `AddPeople.svelte`; Daten aus
  `getTargetAccess` (`grants.remote.ts`: `people` sortiert, `candidates`; Herkunft per `accessAt`
  in `src/lib/access.ts`, mit dem Grant, aus dem sie kommt). „Remove access to all“ über
  `removeGrants` (prüft jeden Grant wie `removeGrant`/`removeInvitationGrant`, alle oder keiner). Geöffnet aus dem Dropdown (Dashboard, Projektseite) und dem Knopf in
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
