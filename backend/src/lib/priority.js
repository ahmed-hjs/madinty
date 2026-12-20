// F-21 : la gravité et le risque viennent de la catégorie ; le poids des soutiens et de l'ancienneté
// est réglable par l'administrateur (SETTINGS).
const SCORE_SQL = `
  WITH w AS (
    SELECT COALESCE((SELECT value::numeric FROM "SETTINGS" WHERE key = 'priority_weight_supports'), 2) AS supports,
           COALESCE((SELECT value::numeric FROM "SETTINGS" WHERE key = 'priority_weight_age'), 1) AS age
  )
  UPDATE "REPORTS" r
     SET priority_score = LEAST(100, ROUND(
           COALESCE(c.severity_weight, 0) * 10
         + COALESCE(c.risk_weight, 0) * 6
         + LEAST((SELECT COUNT(*) FROM "SUPPORTS" s WHERE s.report_id = r.id), 10) * w.supports
         + LEAST(EXTRACT(DAY FROM now() - r.created_at), 10) * w.age
         ))::smallint
    FROM "CATEGORIES" c, w
   WHERE c.id = r.category_id`;

async function refreshScore(client, reportId) {
  await client.query(`${SCORE_SQL} AND r.id = $1`, [reportId]);
}

async function refreshOpenScores(client) {
  await client.query(`${SCORE_SQL} AND r.status NOT IN ('Clos', 'Rejeté')`);
}

module.exports = { refreshScore, refreshOpenScores };
