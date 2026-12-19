const router = require('express').Router();
const { body, query, param } = require('express-validator');
const db = require('../config/db');
const validate = require('../middleware/validate');
const { requireAuth, requireRole, ROLES } = require('../middleware/auth');
const { HttpError, wrap } = require('../lib/http');
const { notify } = require('../lib/notify');
const audit = require('../lib/audit');
const { refreshScore } = require('../lib/priority');
const { teamLoad, LOAD_FORMULA } = require('../lib/teams');
const { resolvePeriod } = require('../lib/period');
const {
  changeReportStatus, changeInterventionStatus, getOrgReport, getOrgIntervention, markResolved,
  addHistory, assertNotMerged,
} = require('../lib/workflow');

router.use(requireAuth, requireRole(ROLES.ORGANISME));
router.use((req, res, next) =>
  req.user.organization_id ? next() : res.status(403).json({ error: 'Compte organisme sans organisme rattaché.' }));

const idParam = param('id').isInt({ min: 1 }).toInt();
const PRIORITIES = ['Basse', 'Moyenne', 'Haute', 'Critique'];
const REJECTION_REASONS = ['Hors compétence', 'Autre organisme concerné', 'Informations insuffisantes', 'Autre'];
const REPORT_STATUSES = ['Soumis', 'En vérification', 'Accepté', 'Affecté', 'En cours', 'Résolu', 'Clos', 'Rejeté'];
const geog = (lng, lat) => `ST_SetSRID(ST_MakePoint(${lng}::float8, ${lat}::float8), 4326)::geography`;

router.get('/me', wrap(async (req, res) => {
  const { rows } = await db.query('SELECT id, name, slug FROM "ORGANIZATIONS" WHERE id = $1', [req.user.organization_id]);
  if (!rows[0]) throw new HttpError(404, 'Organisme introuvable.');
  res.json(rows[0]);
}));

router.get(
  '/reports',
  [
    query('status').optional().isString(),
    query('category_id').optional().isInt({ min: 1 }).toInt(),
    query('q').optional().isString().isLength({ max: 100 }),
    query('merged').optional().isIn(['only', 'include']),
    query('limit').optional().isInt({ min: 1, max: 200 }).toInt(),
    query('offset').optional().isInt({ min: 0 }).toInt(),
  ],
  validate,
  wrap(async (req, res) => {
    const params = [req.user.organization_id];
    const where = ['c.organization_id = $1'];
    // Les doublons regroupés sont exclus des listes de travail, sauf filtre dédié (merged=only|include).
    if (req.query.merged === 'only') where.push('r.duplicate_of_id IS NOT NULL');
    else if (req.query.merged !== 'include') where.push('r.duplicate_of_id IS NULL');
    if (req.query.status) { params.push(req.query.status); where.push(`r.status = $${params.length}::report_status_enum`); }
    if (req.query.category_id) { params.push(req.query.category_id); where.push(`r.category_id = $${params.length}`); }
    if (req.query.q) {
      params.push(`%${req.query.q}%`);
      const n = params.length;
      where.push(`(r.title ILIKE $${n} OR r.reference ILIKE $${n} OR COALESCE(r.address, '') ILIKE $${n})`);
    }
    params.push(req.query.limit || 50, req.query.offset || 0);
    const sql = where.join(' AND ');
    const list = await db.query(
      `SELECT r.id, r.reference, r.title, r.status, r.priority, r.priority_score, r.created_at, r.is_hidden,
              c.id AS category_id, c.label AS category_label,
              r.duplicate_of_id, p.reference AS merged_into_reference,
              (SELECT COUNT(*)::int FROM "SUPPORTS" s WHERE s.report_id = r.id) AS supports_count
         FROM "REPORTS" r JOIN "CATEGORIES" c ON c.id = r.category_id
         LEFT JOIN "REPORTS" p ON p.id = r.duplicate_of_id
        WHERE ${sql}
        ORDER BY COALESCE(r.priority_score, 0) DESC, r.created_at DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    const counts = await db.query(
      `SELECT r.status, COUNT(*)::int AS n FROM "REPORTS" r JOIN "CATEGORIES" c ON c.id = r.category_id
        WHERE c.organization_id = $1 AND r.duplicate_of_id IS NULL GROUP BY r.status`,
      [req.user.organization_id]
    );
    const merged = await db.query(
      `SELECT COUNT(*)::int AS n FROM "REPORTS" r JOIN "CATEGORIES" c ON c.id = r.category_id
        WHERE c.organization_id = $1 AND r.duplicate_of_id IS NOT NULL`,
      [req.user.organization_id]
    );
    res.json({
      items: list.rows,
      counts_by_status: Object.fromEntries(counts.rows.map((c) => [c.status, c.n])),
      merged_count: merged.rows[0].n,
    });
  })
);

router.get('/reports/:id', [idParam], validate, wrap(async (req, res) => {
  const report = await getOrgReport(db, req.params.id, req.user.organization_id);
  // F-16 / RG-16 : recherche de doublons seulement pour un dossier ouvert et non regroupé.
  const searchDuplicates = !report.duplicate_of_id && !['Clos', 'Rejeté'].includes(report.status);
  const [images, history, supports, similar, interventions, mergedInto, mergedReports] = await Promise.all([
    db.query(`SELECT id, context, kind, is_hidden, hidden_reason FROM "REPORT_IMAGES" WHERE report_id = $1 ORDER BY id`, [report.id]),
    db.query(
      `SELECT h.old_status, h.new_status, h.comment, h.created_at, COALESCE(o.name, 'Citoyen') AS actor
         FROM "REPORT_STATUS_HISTORY" h LEFT JOIN "USERS" u ON u.id = h.author_id LEFT JOIN "ORGANIZATIONS" o ON o.id = u.organization_id
        WHERE h.report_id = $1 ORDER BY h.created_at, h.id`, [report.id]),
    db.query('SELECT COUNT(*)::int AS n FROM "SUPPORTS" WHERE report_id = $1', [report.id]),
    searchDuplicates
      ? db.query(
        `SELECT r2.id, r2.reference, r2.title, r2.status, r2.created_at,
                ROUND(ST_Distance(${geog('r2.longitude', 'r2.latitude')}, ${geog('$2', '$3')}))::int AS distance_m
           FROM "REPORTS" r2
          WHERE r2.id <> $1 AND r2.category_id = $4 AND r2.status NOT IN ('Clos', 'Rejeté')
            AND r2.duplicate_of_id IS NULL
            AND r2.created_at BETWEEN $5::timestamptz - interval '30 days' AND $5::timestamptz + interval '30 days'
            AND ST_DWithin(${geog('r2.longitude', 'r2.latitude')}, ${geog('$2', '$3')}, 100)
            AND NOT EXISTS (SELECT 1 FROM "DUPLICATE_DISMISSALS" d
                             WHERE d.report_a_id = LEAST(r2.id, $1) AND d.report_b_id = GREATEST(r2.id, $1))
          ORDER BY distance_m, r2.created_at LIMIT 3`,
        [report.id, report.longitude, report.latitude, report.category_id, report.created_at])
      : { rows: [] },
    db.query(`SELECT id, reference, status FROM "INTERVENTIONS" WHERE report_id = $1 ORDER BY id DESC`, [report.id]),
    report.duplicate_of_id
      ? db.query('SELECT id, reference, title, status FROM "REPORTS" WHERE id = $1', [report.duplicate_of_id])
      : { rows: [] },
    db.query(
      `SELECT id, reference, title, status, created_at FROM "REPORTS" WHERE duplicate_of_id = $1 ORDER BY created_at`,
      [report.id]),
  ]);
  delete report.user_id;
  delete report.hidden_by;
  res.json({
    ...report,
    supports_count: supports.rows[0].n,
    images: images.rows.map((i) => ({ ...i, url: `/api/images/${i.id}` })),
    history: history.rows,
    possible_duplicates: similar.rows,
    interventions: interventions.rows,
    merged_into: mergedInto.rows[0] || null,
    merged_reports: mergedReports.rows,
  });
}));

router.post(
  '/reports/:id/decision',
  [
    idParam,
    body('action').isIn(['verify', 'accept', 'reject']),
    body('reason').optional({ values: 'falsy' }).isIn(REJECTION_REASONS).withMessage('Motif de rejet inconnu.'),
    body('comment').optional({ values: 'falsy' }).trim().isLength({ max: 1000 }),
  ],
  validate,
  wrap(async (req, res) => {
    const { action, reason, comment } = req.body;
    const result = await db.tx(async (client) => {
      const report = await getOrgReport(client, req.params.id, req.user.organization_id, true);
      await assertNotMerged(client, report);
      if (action === 'verify') {
        if (report.status !== 'Soumis') throw new HttpError(409, 'Seul un signalement « Soumis » peut passer en vérification.');
        await changeReportStatus(client, report, 'En vérification', req.user.id, comment);
        await notify(client, report.user_id, report.id, 'statut', `${report.reference} est en cours de vérification.`);
        return 'En vérification';
      }
      if (!['Soumis', 'En vérification'].includes(report.status)) {
        throw new HttpError(409, `Décision impossible : le signalement est « ${report.status} ».`);
      }
      if (action === 'accept') {
        await changeReportStatus(client, report, 'Accepté', req.user.id, comment);
        await notify(client, report.user_id, report.id, 'statut', `${report.reference} a été accepté.`);
        await audit(client, req.user.id, 'report.accept', 'REPORTS', report.id);
        return 'Accepté';
      }
      if (!reason) throw new HttpError(400, 'Un motif de rejet est obligatoire.');
      if (reason === 'Autre' && !comment) throw new HttpError(400, 'Précisez le motif dans le commentaire.');
      await changeReportStatus(client, report, 'Rejeté', req.user.id, comment || reason, {
        rejection_reason: reason, rejection_comment: comment || null,
      });
      await notify(client, report.user_id, report.id, 'rejet', `${report.reference} a été rejeté : ${reason}.`);
      await audit(client, req.user.id, 'report.reject', 'REPORTS', report.id, { reason });
      return 'Rejeté';
    });
    res.json({ status: result });
  })
);

router.post(
  '/reports/:id/priority',
  [idParam, body('priority').isIn(PRIORITIES), body('justification').trim().notEmpty().withMessage('Justification requise.')],
  validate,
  wrap(async (req, res) => {
    await db.tx(async (client) => {
      const report = await getOrgReport(client, req.params.id, req.user.organization_id, true);
      await assertNotMerged(client, report);
      if (['Clos', 'Rejeté'].includes(report.status)) throw new HttpError(409, 'Priorité non modifiable.');
      await client.query(
        `UPDATE "REPORTS" SET priority = $2, priority_justification = $3, priority_set_by = $4 WHERE id = $1`,
        [report.id, req.body.priority, req.body.justification, req.user.id]
      );
      await audit(client, req.user.id, 'report.priority', 'REPORTS', report.id, { priority: req.body.priority });
    });
    res.json({ priority: req.body.priority });
  })
);

// ---------------------------------------------------------------------------
// Doublons (F-16, F-17, F-20, RG-16, RG-17) : décision toujours humaine.
// Le doublon garde son statut (il est « figé ») : c'est duplicate_of_id qui porte l'état
// « regroupé », et tous les compteurs l'excluent. L'annulation n'a donc aucun statut à deviner.
// ---------------------------------------------------------------------------
const lockPair = async (client, a, b, org) => {
  const [first, second] = a < b ? [a, b] : [b, a];
  const r1 = await getOrgReport(client, first, org, true);
  const r2 = await getOrgReport(client, second, org, true);
  return r1.id === a ? [r1, r2] : [r2, r1];
};

router.post(
  '/reports/:id/merge',
  [
    idParam,
    body('target_id').isInt({ min: 1 }).withMessage('Dossier principal requis.').toInt(),
    body('comment').optional({ values: 'falsy' }).trim().isLength({ max: 500 }),
  ],
  validate,
  wrap(async (req, res) => {
    const { target_id: targetId, comment } = req.body;
    if (targetId === req.params.id) throw new HttpError(400, 'Un signalement ne peut pas être regroupé avec lui-même.');
    const out = await db.tx(async (client) => {
      const [dup, target] = await lockPair(client, req.params.id, targetId, req.user.organization_id);
      if (dup.duplicate_of_id) {
        const p = (await client.query('SELECT reference FROM "REPORTS" WHERE id = $1', [dup.duplicate_of_id])).rows[0];
        throw new HttpError(409, `${dup.reference} est déjà regroupé avec ${p?.reference ?? 'un autre dossier'}.`);
      }
      const children = (await client.query('SELECT COUNT(*)::int AS n FROM "REPORTS" WHERE duplicate_of_id = $1', [dup.id])).rows[0].n;
      if (children) throw new HttpError(409, `${dup.reference} est le dossier principal de ${children} doublon(s) : choisissez-le comme dossier principal.`);
      if (dup.category_id !== target.category_id) throw new HttpError(409, 'Les deux signalements n’ont pas la même catégorie.');
      if (['Clos', 'Rejeté'].includes(target.status)) {
        throw new HttpError(409, `Le dossier principal ${target.reference} est « ${target.status} » : un dossier clos ou rejeté ne peut pas recevoir de doublon (RG-16).`);
      }
      if (target.duplicate_of_id) {
        const p = (await client.query('SELECT reference FROM "REPORTS" WHERE id = $1', [target.duplicate_of_id])).rows[0];
        throw new HttpError(409, `${target.reference} est lui-même regroupé avec ${p?.reference ?? 'un autre dossier'} : choisissez ce dossier comme principal.`);
      }
      if (['Résolu', 'Clos', 'Rejeté'].includes(dup.status)) {
        throw new HttpError(409, `${dup.reference} est « ${dup.status} » : seul un signalement encore ouvert peut être regroupé.`);
      }
      const active = (await client.query(
        `SELECT reference FROM "INTERVENTIONS" WHERE report_id = $1 AND status <> 'Terminée' ORDER BY id DESC LIMIT 1`, [dup.id])).rows[0];
      if (active) throw new HttpError(409, `${dup.reference} a une intervention active (${active.reference}) : choisissez-le comme dossier principal.`);

      await client.query('UPDATE "REPORTS" SET duplicate_of_id = $2 WHERE id = $1', [dup.id, target.id]);
      // Les soutiens rejoignent le dossier principal (une seule fois par compte, F-19) ;
      // l'auteur du doublon devient soutien, sauf s'il est l'auteur du dossier principal.
      await client.query(
        `INSERT INTO "SUPPORTS" (report_id, user_id, created_at)
         SELECT $1, s.user_id, s.created_at FROM "SUPPORTS" s
          WHERE s.report_id = $2 AND s.user_id IS DISTINCT FROM $3::bigint
         ON CONFLICT (report_id, user_id) DO NOTHING`,
        [target.id, dup.id, target.user_id]);
      if (dup.user_id && dup.user_id !== target.user_id) {
        await client.query(
          'INSERT INTO "SUPPORTS" (report_id, user_id) VALUES ($1, $2) ON CONFLICT (report_id, user_id) DO NOTHING',
          [target.id, dup.user_id]);
      }
      await refreshScore(client, target.id);
      const note = comment ? ` · ${comment}` : '';
      await addHistory(client, dup, req.user.id, `Regroupé avec ${target.reference}${note}`);
      await addHistory(client, target, req.user.id, `Signalement ${dup.reference} regroupé avec ce dossier${note}`);
      await notify(client, dup.user_id, dup.id, 'regroupement',
        `Votre signalement ${dup.reference} a été regroupé avec ${target.reference}, qui concerne le même problème. Suivez ${target.reference} pour connaître l’avancement.`);
      if (target.user_id && target.user_id !== dup.user_id) {
        await notify(client, target.user_id, target.id, 'regroupement',
          `Un signalement similaire (${dup.reference}) a été regroupé avec votre dossier ${target.reference}.`);
      }
      await audit(client, req.user.id, 'report.merge', 'REPORTS', dup.id, { target_id: target.id });
      return { id: dup.id, reference: dup.reference, duplicate_of_id: target.id, target_reference: target.reference };
    });
    res.json(out);
  })
);

// Annulation : le doublon redevient un dossier autonome avec son statut d'origine (jamais modifié).
// Les soutiens transférés restent acquis au dossier principal : ils traduisent un soutien réel
// au même problème et les retirer réécrirait l'historique (F-19, traçabilité §11).
router.post(
  '/reports/:id/unmerge',
  [idParam, body('comment').optional({ values: 'falsy' }).trim().isLength({ max: 500 })],
  validate,
  wrap(async (req, res) => {
    const out = await db.tx(async (client) => {
      const dup = await getOrgReport(client, req.params.id, req.user.organization_id, true);
      if (!dup.duplicate_of_id) throw new HttpError(409, `${dup.reference} n’est regroupé avec aucun dossier.`);
      const target = (await client.query('SELECT id, reference, status FROM "REPORTS" WHERE id = $1', [dup.duplicate_of_id])).rows[0];
      await client.query('UPDATE "REPORTS" SET duplicate_of_id = NULL WHERE id = $1', [dup.id]);
      const note = req.body.comment ? ` · ${req.body.comment}` : '';
      await addHistory(client, dup, req.user.id, `Regroupement avec ${target.reference} annulé${note}`);
      await addHistory(client, target, req.user.id, `Signalement ${dup.reference} détaché de ce dossier${note}`);
      await notify(client, dup.user_id, dup.id, 'regroupement',
        `Le regroupement de ${dup.reference} avec ${target.reference} a été annulé : votre signalement est de nouveau suivi séparément.`);
      await audit(client, req.user.id, 'report.unmerge', 'REPORTS', dup.id, { target_id: target.id });
      return { id: dup.id, reference: dup.reference, status: dup.status, duplicate_of_id: null };
    });
    res.json(out);
  })
);

// « Ce n'est pas un doublon » : la paire n'est plus jamais proposée.
router.post(
  '/reports/:id/not-duplicate',
  [idParam, body('other_id').isInt({ min: 1 }).withMessage('Signalement à écarter requis.').toInt()],
  validate,
  wrap(async (req, res) => {
    const otherId = req.body.other_id;
    if (otherId === req.params.id) throw new HttpError(400, 'Choisissez un autre signalement.');
    await db.tx(async (client) => {
      const [a, b] = await lockPair(client, req.params.id, otherId, req.user.organization_id);
      await client.query(
        `INSERT INTO "DUPLICATE_DISMISSALS" (report_a_id, report_b_id, dismissed_by)
         VALUES (LEAST($1::bigint, $2::bigint), GREATEST($1::bigint, $2::bigint), $3) ON CONFLICT DO NOTHING`,
        [a.id, b.id, req.user.id]);
      await audit(client, req.user.id, 'report.not_duplicate', 'REPORTS', a.id, { other_id: b.id });
    });
    res.json({ ok: true });
  })
);

// ---------------------------------------------------------------------------
// Équipes (F-24, F-25, RG-09)
// ---------------------------------------------------------------------------
router.get('/teams', wrap(async (req, res) => {
  const { rows } = await db.query(
    `SELECT t.id, t.name, t.domain, t.members_count, t.lead_id, u.full_name AS lead_name,
            COUNT(i.id) FILTER (WHERE i.status = 'En cours')::int AS en_cours,
            COUNT(i.id) FILTER (WHERE i.status IN ('À affecter', 'Affectée'))::int AS a_faire,
            COUNT(i.id) FILTER (WHERE i.status = 'À valider')::int AS a_valider,
            COUNT(i.id) FILTER (WHERE i.status = 'Terminée')::int AS terminees
       FROM "TEAMS" t
       LEFT JOIN "USERS" u ON u.id = t.lead_id
       LEFT JOIN "INTERVENTIONS" i ON i.team_id = t.id
      WHERE t.organization_id = $1
      GROUP BY t.id, u.full_name ORDER BY t.name`,
    [req.user.organization_id]
  );
  res.json(rows.map((t) => ({ ...t, charge: teamLoad(t), charge_formula: LOAD_FORMULA })));
}));

router.get('/team-leads', wrap(async (req, res) => {
  const { rows } = await db.query(
    `SELECT id, full_name FROM "USERS"
      WHERE organization_id = $1 AND role = 'Responsable d''équipe' AND state = 'Actif' ORDER BY full_name`,
    [req.user.organization_id]
  );
  res.json(rows);
}));

async function assertTeamLead(client, leadId, organizationId) {
  if (leadId === null || leadId === undefined) return;
  const { rows } = await client.query(
    `SELECT id FROM "USERS" WHERE id = $1 AND role = 'Responsable d''équipe' AND organization_id = $2 AND state = 'Actif'`,
    [leadId, organizationId]);
  if (!rows[0]) throw new HttpError(400, 'Le responsable doit être un compte « Responsable d’équipe » actif de votre organisme.');
}

async function assertTeamNameFree(client, name, organizationId, excludeId = null) {
  const { rows } = await client.query(
    `SELECT 1 FROM "TEAMS" WHERE organization_id = $1 AND lower(name) = lower($2) AND ($3::bigint IS NULL OR id <> $3)`,
    [organizationId, name, excludeId]);
  if (rows[0]) throw new HttpError(409, 'Une équipe porte déjà ce nom dans votre organisme.');
}

const teamFields = (optional) => {
  const opt = (chain) => (optional ? chain.optional() : chain);
  return [
    opt(body('name')).trim().isLength({ min: 2, max: 255 }).withMessage('Nom d’équipe requis (2 à 255 caractères).'),
    body('domain').optional({ values: 'null' }).trim().isLength({ max: 255 }).withMessage('Domaine : 255 caractères maximum.'),
    body('lead_id').optional({ values: 'null' }).isInt({ min: 1 }).withMessage('Responsable invalide.').toInt(),
    opt(body('members_count')).isInt({ min: 0, max: 500 }).withMessage('Nombre de membres entre 0 et 500.').toInt(),
  ];
};

router.post('/teams', teamFields(false), validate, wrap(async (req, res) => {
  const { name, domain, members_count: members } = req.body;
  const leadId = req.body.lead_id ?? null;
  const row = await db.tx(async (client) => {
    await assertTeamLead(client, leadId, req.user.organization_id);
    await assertTeamNameFree(client, name, req.user.organization_id);
    const { rows } = await client.query(
      `INSERT INTO "TEAMS" (organization_id, lead_id, name, domain, members_count)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, name, domain, members_count, lead_id`,
      [req.user.organization_id, leadId, name, domain || null, members]);
    await audit(client, req.user.id, 'team.create', 'TEAMS', rows[0].id, { name });
    return rows[0];
  });
  res.status(201).json(row);
}));

router.patch('/teams/:id', [idParam, ...teamFields(true)], validate, wrap(async (req, res) => {
  const row = await db.tx(async (client) => {
    const team = (await client.query(
      'SELECT * FROM "TEAMS" WHERE id = $1 AND organization_id = $2 FOR UPDATE', [req.params.id, req.user.organization_id])).rows[0];
    if (!team) throw new HttpError(404, 'Équipe introuvable.');
    const sets = [];
    const params = [team.id];
    const set = (col, value) => { params.push(value); sets.push(`${col} = $${params.length}`); };
    if (req.body.name !== undefined) {
      await assertTeamNameFree(client, req.body.name, req.user.organization_id, team.id);
      set('name', req.body.name);
    }
    if (req.body.domain !== undefined) set('domain', req.body.domain || null);
    if (req.body.members_count !== undefined) set('members_count', req.body.members_count);
    if (req.body.lead_id !== undefined) {
      await assertTeamLead(client, req.body.lead_id, req.user.organization_id);
      set('lead_id', req.body.lead_id);
    }
    if (!sets.length) throw new HttpError(400, 'Aucune modification fournie.');
    const { rows } = await client.query(
      `UPDATE "TEAMS" SET ${sets.join(', ')} WHERE id = $1 RETURNING id, name, domain, members_count, lead_id`, params);
    await audit(client, req.user.id, 'team.update', 'TEAMS', team.id, {
      fields: Object.keys(req.body).filter((k) => ['name', 'domain', 'members_count', 'lead_id'].includes(k)),
    });
    return rows[0];
  });
  res.json(row);
}));

// Suppression refusée tant qu'une intervention de l'équipe n'est pas terminée. Les interventions
// terminées gardent leur historique (team_id passe à NULL) ; le nom de l'équipe reste dans l'audit.
router.delete('/teams/:id', [idParam], validate, wrap(async (req, res) => {
  await db.tx(async (client) => {
    const team = (await client.query(
      'SELECT * FROM "TEAMS" WHERE id = $1 AND organization_id = $2 FOR UPDATE', [req.params.id, req.user.organization_id])).rows[0];
    if (!team) throw new HttpError(404, 'Équipe introuvable.');
    const active = (await client.query(
      `SELECT COUNT(*)::int AS n FROM "INTERVENTIONS" WHERE team_id = $1 AND status <> 'Terminée'`, [team.id])).rows[0].n;
    if (active) throw new HttpError(409, `Suppression impossible : ${active} intervention(s) active(s). Terminez-les ou réaffectez-les d’abord.`);
    await client.query('DELETE FROM "TEAMS" WHERE id = $1', [team.id]);
    await audit(client, req.user.id, 'team.delete', 'TEAMS', team.id, { name: team.name });
  });
  res.status(204).end();
}));

router.get('/interventions', [query('status').optional().isString(), query('team_id').optional().isInt({ min: 1 }).toInt()], validate, wrap(async (req, res) => {
  const params = [req.user.organization_id];
  const where = ['i.organization_id = $1'];
  if (req.query.status) { params.push(req.query.status); where.push(`i.status = $${params.length}::intervention_status_enum`); }
  if (req.query.team_id) { params.push(req.query.team_id); where.push(`i.team_id = $${params.length}`); }
  const { rows } = await db.query(
    `SELECT i.id, i.reference, i.status, i.priority, i.planned_date, i.report_id,
            r.reference AS report_reference, r.title, t.name AS team_name
       FROM "INTERVENTIONS" i JOIN "REPORTS" r ON r.id = i.report_id LEFT JOIN "TEAMS" t ON t.id = i.team_id
      WHERE ${where.join(' AND ')} ORDER BY i.id DESC`,
    params
  );
  res.json(rows);
}));

router.get('/interventions/:id', [idParam], validate, wrap(async (req, res) => {
  const iv = await getOrgIntervention(db, req.params.id, req.user.organization_id);
  const [report, team, images, history] = await Promise.all([
    db.query(
      `SELECT r.reference, r.title, r.address, r.description, c.label AS category_label
         FROM "REPORTS" r JOIN "CATEGORIES" c ON c.id = r.category_id
        WHERE r.id = $1`, [iv.report_id]),
    db.query('SELECT name FROM "TEAMS" WHERE id = $1', [iv.team_id]),
    db.query(`SELECT id, context, kind FROM "REPORT_IMAGES" WHERE intervention_id = $1 ORDER BY id`, [iv.id]),
    db.query(`SELECT old_status, new_status, comment, created_at FROM "INTERVENTION_HISTORY" WHERE intervention_id = $1 ORDER BY created_at, id`, [iv.id]),
  ]);
  const rep = report.rows[0];
  res.json({
    ...iv,
    report_reference: rep.reference,
    title: rep.title,
    team_name: team.rows[0]?.name ?? null,
    report: { title: rep.title, address: rep.address, description: rep.description, category_label: rep.category_label },
    images: images.rows.map((i) => ({ ...i, url: `/api/images/${i.id}` })),
    history: history.rows,
  });
}));

router.post(
  '/interventions',
  [
    body('report_id').isInt({ min: 1 }).toInt(),
    body('team_id').isInt({ min: 1 }).toInt(),
    body('lead_id').optional({ values: 'falsy' }).isInt({ min: 1 }).toInt(),
    body('priority').optional({ values: 'falsy' }).isIn(PRIORITIES),
    body('planned_date').optional({ values: 'falsy' }).isISO8601(),
    body('instructions').optional({ values: 'falsy' }).trim().isLength({ max: 2000 }),
  ],
  validate,
  wrap(async (req, res) => {
    const created = await db.tx(async (client) => {
      const report = await getOrgReport(client, req.body.report_id, req.user.organization_id, true);
      await assertNotMerged(client, report);
      if (report.status !== 'Accepté') throw new HttpError(409, 'Seul un signalement accepté peut recevoir une intervention.');

      const team = (await client.query('SELECT * FROM "TEAMS" WHERE id = $1 AND organization_id = $2', [req.body.team_id, req.user.organization_id])).rows[0];
      if (!team) throw new HttpError(400, 'Équipe inconnue pour votre organisme.');
      const leadId = req.body.lead_id || team.lead_id;
      if (!leadId) throw new HttpError(400, 'Cette équipe n’a pas de responsable : précisez lead_id.');
      const lead = (await client.query(
        `SELECT id FROM "USERS" WHERE id = $1 AND role = 'Responsable d''équipe' AND organization_id = $2 AND state = 'Actif'`,
        [leadId, req.user.organization_id])).rows[0];
      if (!lead) throw new HttpError(400, 'Responsable d’équipe invalide.');

      const { rows: [{ id }] } = await client.query(`SELECT nextval(pg_get_serial_sequence('"INTERVENTIONS"', 'id')) AS id`);
      const reference = `INT-${String(id).padStart(4, '0')}`;
      const priority = req.body.priority || report.priority || null;
      const ins = await client.query(
        `INSERT INTO "INTERVENTIONS" (id, reference, report_id, organization_id, team_id, lead_id, created_by, priority, planned_date, instructions, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'Affectée')
         RETURNING id, reference, status, report_id, team_id, lead_id, priority, planned_date`,
        [id, reference, report.id, req.user.organization_id, team.id, leadId, req.user.id, priority, req.body.planned_date || null, req.body.instructions || null]
      );
      await client.query(
        `INSERT INTO "INTERVENTION_HISTORY" (intervention_id, author_id, old_status, new_status, comment) VALUES ($1, $2, NULL, 'Affectée', 'Intervention créée et affectée')`,
        [id, req.user.id]);
      await changeReportStatus(client, report, 'Affecté', req.user.id, `Affecté à ${team.name}`);
      await notify(client, leadId, report.id, 'affectation', `Nouvelle mission ${reference} affectée à ${team.name}.`);
      await notify(client, report.user_id, report.id, 'statut', `${report.reference} a été affecté à une équipe d’intervention.`);
      await audit(client, req.user.id, 'intervention.create', 'INTERVENTIONS', id);
      return ins.rows[0];
    });
    res.status(201).json(created);
  })
);

router.post(
  '/interventions/:id/validate',
  [idParam, body('approve').isBoolean().toBoolean(), body('comment').optional({ values: 'falsy' }).trim().isLength({ max: 1000 })],
  validate,
  wrap(async (req, res) => {
    const { approve, comment } = req.body;
    const out = await db.tx(async (client) => {
      const iv = await getOrgIntervention(client, req.params.id, req.user.organization_id, true);
      if (iv.status !== 'À valider') throw new HttpError(409, 'Cette intervention n’est pas en attente de validation.');
      const report = await getOrgReport(client, iv.report_id, req.user.organization_id, true);

      if (!approve) {
        if (!comment) throw new HttpError(400, 'Indiquez ce qui doit être corrigé.');
        await changeInterventionStatus(client, iv, 'En cours', req.user.id, `Renvoyée à l’équipe : ${comment}`);
        await notify(client, iv.lead_id, report.id, 'renvoi', `Mission ${iv.reference} renvoyée : ${comment}`);
        return { intervention: 'En cours', report: report.status };
      }
      if (!iv.work_report || !iv.work_report.trim()) throw new HttpError(409, 'Compte rendu manquant (RG-10).');
      const photos = await client.query('SELECT COUNT(*)::int AS n FROM "REPORT_IMAGES" WHERE intervention_id = $1', [iv.id]);
      if (photos.rows[0].n === 0 && req.body.allow_without_photo !== true) {
        throw new HttpError(409, 'Aucune preuve photo jointe. Renvoyez à l’équipe ou confirmez avec allow_without_photo.');
      }
      await changeInterventionStatus(client, iv, 'Terminée', req.user.id, comment || 'Compte rendu validé', {
        validated_by: req.user.id, validated_at: new Date(),
      });
      await markResolved(client, report, req.user.id, 'Intervention validée par l’organisme');
      await notify(client, report.user_id, report.id, 'resolution',
        `${report.reference} est résolu. Le problème est-il bien réglé ? Confirmez ou contestez.`);
      await audit(client, req.user.id, 'intervention.validate', 'INTERVENTIONS', iv.id);
      return { intervention: 'Terminée', report: 'Résolu' };
    });
    res.json(out);
  })
);

router.get('/contestations', [query('state').optional().isIn(['a_examiner', 'traitees'])], validate, wrap(async (req, res) => {
  const cond = req.query.state === 'traitees' ? 'k.decision IS NOT NULL' : req.query.state === 'a_examiner' ? 'k.decision IS NULL' : 'TRUE';
  const { rows } = await db.query(
    `SELECT k.id, k.report_id, r.reference AS report_reference, r.title, k.message, k.decision, k.decision_reason,
            k.escalated_to_admin, k.created_at,
            (SELECT iv.work_report FROM "INTERVENTIONS" iv WHERE iv.report_id = r.id ORDER BY iv.id DESC LIMIT 1) AS work_report,
            (SELECT COALESCE(json_agg(json_build_object('id', im.id, 'url', '/api/images/' || im.id)), '[]'::json)
               FROM "REPORT_IMAGES" im WHERE im.contestation_id = k.id) AS images
       FROM "CONTESTATIONS" k JOIN "REPORTS" r ON r.id = k.report_id JOIN "CATEGORIES" c ON c.id = r.category_id
      WHERE c.organization_id = $1 AND ${cond}
      ORDER BY k.created_at DESC`,
    [req.user.organization_id]
  );
  res.json(rows);
}));

router.post(
  '/contestations/:id/decision',
  [
    idParam,
    body('decision').optional().isIn(['Acceptée', 'Rejetée']),
    body('reason').optional({ values: 'falsy' }).trim().isLength({ max: 1000 }),
    body('escalate').optional().isBoolean().toBoolean(),
  ],
  validate,
  wrap(async (req, res) => {
    const { decision, reason, escalate } = req.body;
    await db.tx(async (client) => {
      const { rows } = await client.query(
        `SELECT k.*, c.organization_id FROM "CONTESTATIONS" k JOIN "REPORTS" r ON r.id = k.report_id JOIN "CATEGORIES" c ON c.id = r.category_id
          WHERE k.id = $1 AND c.organization_id = $2 FOR UPDATE OF k`,
        [req.params.id, req.user.organization_id]);
      const k = rows[0];
      if (!k) throw new HttpError(404, 'Contestation introuvable.');
      await decideContestation(client, k, req.user, { decision, reason, escalate });
    });
    res.json({ ok: true });
  })
);

async function decideContestation(client, k, user, { decision, reason, escalate }) {
  if (k.decision) throw new HttpError(409, 'Contestation déjà traitée.');
  if (escalate) {
    if (user.role !== ROLES.ORGANISME) throw new HttpError(400, 'Seul l’organisme peut saisir l’administrateur.');
    await client.query('UPDATE "CONTESTATIONS" SET escalated_to_admin = TRUE WHERE id = $1', [k.id]);
    await audit(client, user.id, 'contestation.escalate', 'CONTESTATIONS', k.id);
    return;
  }
  if (!decision) throw new HttpError(400, 'Décision requise.');
  if (!reason) throw new HttpError(400, decision === 'Acceptée' ? 'Commentaire officiel requis.' : 'Motif de rejet requis (visible par le citoyen).');
  const report = (await client.query('SELECT * FROM "REPORTS" WHERE id = $1 FOR UPDATE', [k.report_id])).rows[0];
  await client.query(
    'UPDATE "CONTESTATIONS" SET decision = $2, decision_reason = $3, decided_by = $4 WHERE id = $1',
    [k.id, decision, reason, user.id]);
  if (decision === 'Acceptée') {
    await changeReportStatus(client, report, 'En cours', user.id, `Contestation acceptée : ${reason}`, { contest_deadline: null });
    const iv = (await client.query('SELECT * FROM "INTERVENTIONS" WHERE report_id = $1 ORDER BY id DESC LIMIT 1', [report.id])).rows[0];
    if (iv && iv.status === 'Terminée') {
      await changeInterventionStatus(client, iv, 'En cours', user.id, 'Réouverture après contestation');
      await notify(client, iv.lead_id, report.id, 'reouverture', `Mission ${iv.reference} rouverte après contestation.`);
    }
    await notify(client, report.user_id, report.id, 'contestation', `Votre contestation est acceptée : ${report.reference} repasse en cours.`);
  } else {
    await notify(client, report.user_id, report.id, 'contestation', `Votre contestation est rejetée : ${reason}`);
  }
  await audit(client, user.id, `contestation.${decision}`, 'CONTESTATIONS', k.id);
}

// ---------------------------------------------------------------------------
// Indicateurs (F-34, F-35, F-15) : agrégats seuls, aucune donnée personnelle (RG-03).
// Une seule requête : un CTE « scoped » (périmètre + filtres, doublons exclus) puis les agrégats.
// Zone : centre de zone le plus proche dans la limite de son rayon (PostGIS, calcul à la volée).
// ---------------------------------------------------------------------------
const GRID = 0.005; // ≈ 550 m : cellule d'agrégation de la carte de concentration

router.get(
  '/indicators',
  [
    query('months').optional().isInt({ min: 1, max: 24 }).toInt(),
    query('from').optional().isISO8601().withMessage('Date de début invalide.'),
    query('to').optional().isISO8601().withMessage('Date de fin invalide.'),
    query('category_id').optional().isInt({ min: 1 }).toInt(),
    query('status').optional().isIn(REPORT_STATUSES).withMessage('Statut inconnu.'),
    query('zone').optional().isInt({ min: 1 }).toInt(),
  ],
  validate,
  wrap(async (req, res) => {
    const org = req.user.organization_id;
    const period = resolvePeriod(req.query);
    const { category_id: categoryId, status, zone } = req.query;

    if (categoryId) {
      const ok = await db.query('SELECT 1 FROM "CATEGORIES" WHERE id = $1 AND organization_id = $2', [categoryId, org]);
      if (!ok.rows[0]) throw new HttpError(400, 'Cette catégorie n’appartient pas à votre organisme.');
    }
    if (zone) {
      const ok = await db.query('SELECT 1 FROM "ZONES" WHERE id = $1', [zone]);
      if (!ok.rows[0]) throw new HttpError(400, 'Zone inconnue.');
    }

    const params = [org, period.from, period.to];
    const where = ['c.organization_id = $1', 'r.duplicate_of_id IS NULL', 'r.created_at >= $2', 'r.created_at <= $3'];
    const add = (sql, value) => { params.push(value); where.push(sql.replace('?', `$${params.length}`)); };
    if (categoryId) add('r.category_id = ?', categoryId);
    if (status) add('r.status = ?::report_status_enum', status);
    if (zone) add('zn.id = ?', zone);
    const days = `EXTRACT(EPOCH FROM (s.resolved_at - s.created_at)) / 86400`;

    const { rows: [k] } = await db.query(
      `WITH scoped AS (
         SELECT r.id, r.status, r.created_at, r.resolved_at, r.latitude, r.longitude,
                c.id AS category_id, c.label AS category_label, zn.id AS zone_id, zn.name AS zone_name
           FROM "REPORTS" r
           JOIN "CATEGORIES" c ON c.id = r.category_id
           CROSS JOIN LATERAL (SELECT ${geog('r.longitude', 'r.latitude')} AS g) pt
           LEFT JOIN LATERAL (
             SELECT z.id, z.name FROM "ZONES" z
              WHERE ST_DWithin(${geog('z.center_lng', 'z.center_lat')}, pt.g, z.radius_m)
              ORDER BY ST_Distance(${geog('z.center_lng', 'z.center_lat')}, pt.g), z.id
              LIMIT 1) zn ON TRUE
          WHERE ${where.join(' AND ')}
       ),
       months AS (
         SELECT generate_series(date_trunc('month', $2::timestamptz), date_trunc('month', $3::timestamptz), interval '1 month') AS m
       )
       SELECT
         (SELECT json_build_object(
            'total', COUNT(*),
            'a_examiner', COUNT(*) FILTER (WHERE s.status IN ('Soumis', 'En vérification')),
            'en_cours', COUNT(*) FILTER (WHERE s.status IN ('Accepté', 'Affecté', 'En cours')),
            'resolus', COUNT(*) FILTER (WHERE s.status IN ('Résolu', 'Clos')),
            'en_attente', COUNT(*) FILTER (WHERE s.status NOT IN ('Résolu', 'Clos', 'Rejeté')),
            'delai_moyen', AVG(${days}) FILTER (WHERE s.resolved_at IS NOT NULL),
            'delai_median', PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY ${days}) FILTER (WHERE s.resolved_at IS NOT NULL)
          ) FROM scoped s) AS kpi,
         (SELECT COUNT(*)::int FROM "CONTESTATIONS" kk JOIN scoped s ON s.id = kk.report_id) AS contestations,
         (SELECT COALESCE(json_agg(x ORDER BY x.mois), '[]'::json) FROM (
            SELECT to_char(mo.m, 'YYYY-MM') AS mois,
                   (SELECT COUNT(*) FROM scoped s WHERE date_trunc('month', s.created_at) = mo.m)::int AS recus,
                   (SELECT COUNT(*) FROM scoped s WHERE date_trunc('month', s.resolved_at) = mo.m)::int AS resolus
              FROM months mo) x) AS par_mois,
         (SELECT COALESCE(json_agg(x ORDER BY x.total DESC, x.label), '[]'::json) FROM (
            SELECT s.category_id, s.category_label AS label, COUNT(*)::int AS total,
                   COUNT(*) FILTER (WHERE s.status IN ('Résolu', 'Clos'))::int AS resolus,
                   AVG(${days}) FILTER (WHERE s.resolved_at IS NOT NULL) AS delai_moyen_jours
              FROM scoped s GROUP BY s.category_id, s.category_label) x) AS par_categorie,
         (SELECT COALESCE(json_agg(x ORDER BY x.total DESC, x.name), '[]'::json) FROM (
            SELECT s.zone_id, COALESCE(s.zone_name, 'Hors zones') AS name, COUNT(*)::int AS total,
                   COUNT(*) FILTER (WHERE s.status IN ('Résolu', 'Clos'))::int AS resolus,
                   COUNT(*) FILTER (WHERE s.status NOT IN ('Résolu', 'Clos', 'Rejeté'))::int AS en_attente
              FROM scoped s GROUP BY s.zone_id, s.zone_name) x) AS par_zone,
         (SELECT COALESCE(json_agg(x), '[]'::json) FROM (
            SELECT (ROUND(s.latitude / ${GRID}) * ${GRID})::float8 AS lat,
                   (ROUND(s.longitude / ${GRID}) * ${GRID})::float8 AS lng, COUNT(*)::int AS count
              FROM scoped s GROUP BY 1, 2) x) AS concentration,
         (SELECT COALESCE(json_agg(json_build_object('id', z.id, 'name', z.name) ORDER BY z.name), '[]'::json) FROM "ZONES" z) AS zones,
         (SELECT COALESCE(json_agg(json_build_object('id', c.id, 'label', c.label) ORDER BY c.label), '[]'::json)
            FROM "CATEGORIES" c WHERE c.organization_id = $1) AS categories,
         (SELECT name FROM "ORGANIZATIONS" WHERE id = $1) AS perimetre`,
      params
    );
    const kpi = k.kpi;
    const round1 = (v) => (v === null || v === undefined ? null : Math.round(v * 10) / 10);
    res.json({
      perimetre: k.perimetre,
      periode: period.label,
      periode_debut: period.from.toISOString(),
      periode_fin: period.to.toISOString(),
      filtres: { category_id: categoryId || null, status: status || null, zone: zone || null },
      total: kpi.total, a_examiner: kpi.a_examiner, en_cours: kpi.en_cours, en_attente: kpi.en_attente, resolus: kpi.resolus,
      taux_resolution: kpi.total ? Math.round((kpi.resolus / kpi.total) * 100) : 0,
      delai_moyen_jours: round1(kpi.delai_moyen),
      delai_median_jours: round1(kpi.delai_median),
      contestations: k.contestations,
      taux_contestation: kpi.resolus ? Math.round((k.contestations / kpi.resolus) * 100) : 0,
      par_mois: k.par_mois,
      par_categorie: k.par_categorie.map((c) => ({ ...c, delai_moyen_jours: round1(c.delai_moyen_jours) })),
      par_zone: k.par_zone,
      concentration: k.concentration,
      zones: k.zones,
      categories: k.categories,
      note: 'Pas de classement entre organismes ; les délais dépendent de la nature des interventions.',
    });
  })
);

module.exports = router;
module.exports.decideContestation = decideContestation;
