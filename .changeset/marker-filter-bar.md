---
"@postpin-io/postpin": minor
---

A bar under the marker list's header picks the categories to filter for and shows the active filters as chips, each with an × to remove it; the funnel at its end clears all filters, the search included. The category choice moved there from the list's menu. Fixed: the category filter was the same for every project, so one picked in another project, or a category deleted since, hid all markers without anything showing why. It is now remembered per project and only counts categories the project has; a share link filters no categories. Filters picked before this version are reset once
