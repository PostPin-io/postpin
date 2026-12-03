-- The newest change of each export and of the markers in it: its own updatedAt (rename, upload
-- finished, markers left it, ...), its markers' (content), their responses'. See
-- postpin's lib/server/activity.ts, which goes on from here to timelines and projects.
-- @param $1:exportIds
SELECT a."exportId" AS "id",
       MAX(a."at")  AS "at"
FROM (
    SELECT e.id AS "exportId", e."updatedAt" AS "at"
    FROM export e
    WHERE e.id = ANY($1::text[])
    UNION ALL
    SELECT m."exportId", m."updatedAt"
    FROM marker m
    WHERE m."exportId" = ANY($1::text[])
    UNION ALL
    SELECT m."exportId", r."updatedAt"
    FROM response r
    JOIN marker m ON m.id = r."markerId"
    WHERE m."exportId" = ANY($1::text[])
) a
GROUP BY a."exportId"
