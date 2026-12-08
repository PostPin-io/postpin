---
"@postpin-io/plugin-core": minor
---

Done markers stay in PostPin only, the program shows what's open: a pull no longer brings markers closed in PostPin into the program and takes the ones it has out of it, and a push takes out the markers it closes (#Done typed in the program). Opened again in PostPin, a marker comes back with the next pull. Taking a done marker out deletes nothing, so it happens in "Add & update" too; the preview shows these lines with the archive icon on the right ("Removed"), each can be left out, and the backup lets the history undo it. A done marker missing from the program no longer counts as deleted there. When a pull leaves out done markers, the preview, or the message without one, says how many stay in PostPin only
