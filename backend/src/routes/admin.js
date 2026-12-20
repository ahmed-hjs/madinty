const router = require('express').Router();
const bcrypt = require('bcrypt');
const { body, query, param } = require('express-validator');
const db = require('../config/db');
const validate = require('../middleware/validate');
const { requireAuth, requireRole, ROLES } = require('../middleware/auth');
const { HttpError, wrap } = require('../lib/http');
const audit = require('../lib/audit');
const { notify } = require('../lib/notify');
const { uniqueSlug } = require('../lib/slug');
const { refreshOpenScores } = require('../lib/priority');
const { decideContestation } = require('./organisme');

router.use(requireAuth, requireRole(ROLES.ADMIN));
const idParam = param('id').isInt({ min: 1 }).toInt();
const ROLE_VALUES = Object.values(ROLES);

router.get('/users', [query('role').optional().isIn(ROLE_VALUES)], validate, wrap(async (req, res) => {
  const params = [];
  let where = '';
  if (req.query.role) { params.push(req.query.role); where = 'WHERE u.role = $1::role_enum'; }
  const { rows } = await db.query(
    `SELECT u.id, u.full_name, u.email, u.role, u.state, u.organization_id, o.name AS organization_name, u.created_at
       FROM "USERS" u LEFT JOIN "ORGANIZATIONS" o ON o.id = u.organization_id ${where} ORDER BY u.id`, params);
  res.json(rows);
}));

router.post(
  '/users',
  [
    body('full_name').trim().isLength({ min: 2, max: 255 }),
    body('email').trim().isEmail().normalizeEmail(),
    body('password').isLength({ min: 8, max: 72 }).matches(/[A-Z]/).matches(/[0-9]/),
    body('role').isIn(ROLE_VALUES),
    body('organization_id').optional({ values: 'falsy' }).isInt({ min: 1 }).toInt(),
  ],
  validate,
  wrap(async (req, res) => {
    const { full_name, email, password, role, organization_id } = req.body;
    if ([ROLES.ORGANISME, ROLES.EQUIPE].includes(role) && !organization_id) throw new HttpError(400, 'organization_id requis pour ce rôle.');
    try {
      const hash = await bcrypt.hash(password, 10);
      const out = await db.tx(async (client) => {
        const { rows } = await client.query(
          `INSERT INTO "USERS" (organization_id, full_name, email, password_hash, role, state, privacy_accepted_at)
           VALUES ($1, $2, $3, $4, $5::role_enum, 'Actif', CURRENT_TIMESTAMP) RETURNING id, full_name, email, role, state, organization_id`,
          [organization_id || null, full_name, email, hash, role]);
        await audit(client, req.user.id, 'user.create', 'USERS', rows[0].id, { role });
        return rows[0];
      });
      res.status(201).json(out);
    } catch (err) {
      if (err.code === '23505') throw new HttpError(409, 'Cet e-mail est déjà utilisé.');
      if (err.code === '23503') throw new HttpError(400, 'Organisme inconnu.');
      throw err;
    }
  })
);

router.patch(
  '/users/:id',
  [idParam, body('role').optional().isIn(ROLE_VALUES), body('state').optional().isIn(['Actif', 'Inactif', 'Suspendu'])],
  validate,
  wrap(async (req, res) => {
    const { role, state } = req.body;
    if (req.params.id === req.user.id && (state && state !== 'Actif' || role && role !== ROLES.ADMIN)) {
      throw new HttpError(400, 'Vous ne pouvez pas vous retirer vos propres droits.');
    }
    const row = await db.tx(async (client) => {
      const { rows } = await client.query(
        `UPDATE "USERS" SET role = COALESCE($2::role_enum, role), state = COALESCE($3::state_enum, state) WHERE id = $1
         RETURNING id, full_name, email, role, state, organization_id`, [req.params.id, role || null, state || null]);
      if (!rows[0]) throw new HttpError(404, 'Utilisateur introuvable.');
      await audit(client, req.user.id, 'user.update', 'USERS', rows[0].id, { role, state });
      return rows[0];
    });
    res.json(row);
  })
);

router.get('/organizations', wrap(async (_req, res) => {
  const { rows } = await db.query(
    `SELECT o.id, o.name, o.slug, o.type, o.description, o.public_email, o.public_phone, o.opening_hours,
            (SELECT COUNT(*)::int FROM "TEAMS" t WHERE t.organization_id = o.id) AS teams,
            (SELECT COUNT(*)::int FROM "CATEGORIES" c WHERE c.organization_id = o.id) AS categories,
            (SELECT COUNT(*)::int FROM "USERS" u WHERE u.organization_id = o.id) AS users,
            (SELECT COUNT(*)::int FROM "INTERVENTIONS" i WHERE i.organization_id = o.id) AS interventions
       FROM "ORGANIZATIONS" o ORDER BY o.name`);
  res.json(rows);
}));

const ORG_COLUMNS = 'id, name, slug, type, description, public_email, public_phone, opening_hours';
const orgFields = (optional) => {
  const opt = (chain) => (optional ? chain.optional() : chain);
  const text = (field, max, label) =>
    body(field).optional({ values: 'null' }).trim().isLength({ max }).withMessage(`${label} : ${max} caractères maximum.`);
  return [
    opt(body('name')).trim().isLength({ min: 2, max: 255 }).withMessage('Nom requis (2 à 255 caractères).'),
    text('type', 100, 'Type'),
    text('description', 2000, 'Description'),
    body('public_email').optional({ values: 'falsy' }).trim().isEmail().withMessage('E-mail public invalide.')
      .isLength({ max: 255 }).withMessage('E-mail : 255 caractères maximum.'),
    text('public_phone', 50, 'Téléphone'),
    text('opening_hours', 255, 'Horaires'),
  ];
};
const ORG_EDITABLE = ['type', 'description', 'public_email', 'public_phone', 'opening_hours'];

router.post('/organizations', orgFields(false), validate, wrap(async (req, res) => {
  try {
    const row = await db.tx(async (client) => {
      const slug = await uniqueSlug(client, req.body.name);
      const { rows } = await client.query(
        `INSERT INTO "ORGANIZATIONS" (name, slug, type, description, public_email, public_phone, opening_hours)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${ORG_COLUMNS}`,
        [req.body.name, slug, ...ORG_EDITABLE.map((f) => req.body[f] || null)]);
      await audit(client, req.user.id, 'organization.create', 'ORGANIZATIONS', rows[0].id, { name: rows[0].name, slug });
      return rows[0];
    });
    res.status(201).json(row);
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, 'Un organisme porte déjà ce nom.');
    throw err;
  }
}));

// Le slug n'est régénéré que si le nom change : /organismes/:slug suit alors le nouveau nom.
router.patch('/organizations/:id', [idParam, ...orgFields(true)], validate, wrap(async (req, res) => {
  try {
    const row = await db.tx(async (client) => {
      const org = (await client.query('SELECT * FROM "ORGANIZATIONS" WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!org) throw new HttpError(404, 'Organisme introuvable.');
      const sets = [];
      const params = [org.id];
      const set = (col, value) => { params.push(value); sets.push(`${col} = $${params.length}`); };
      if (req.body.name !== undefined && req.body.name !== org.name) {
        set('name', req.body.name);
        set('slug', await uniqueSlug(client, req.body.name, org.id));
      }
      for (const f of ORG_EDITABLE) if (req.body[f] !== undefined) set(f, req.body[f] || null);
      if (!sets.length) return org;
      const { rows } = await client.query(`UPDATE "ORGANIZATIONS" SET ${sets.join(', ')} WHERE id = $1 RETURNING ${ORG_COLUMNS}`, params);
      await audit(client, req.user.id, 'organization.update', 'ORGANIZATIONS', org.id, {
        fields: ['name', ...ORG_EDITABLE].filter((f) => req.body[f] !== undefined),
        ...(rows[0].slug !== org.slug ? { old_slug: org.slug, slug: rows[0].slug } : {}),
      });
      return rows[0];
    });
    const { id, name, slug, type, description, public_email, public_phone, opening_hours } = row;
    res.json({ id, name, slug, type, description, public_email, public_phone, opening_hours });
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, 'Un organisme porte déjà ce nom.');
    throw err;
  }
}));

router.delete('/organizations/:id', [idParam], validate, wrap(async (req, res) => {
  await db.tx(async (client) => {
    const org = (await client.query('SELECT id, name FROM "ORGANIZATIONS" WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!org) throw new HttpError(404, 'Organisme introuvable.');
    const { rows: [n] } = await client.query(
      `SELECT (SELECT COUNT(*) FROM "CATEGORIES" WHERE organization_id = $1)::int AS categories,
              (SELECT COUNT(*) FROM "USERS" WHERE organization_id = $1)::int AS users,
              (SELECT COUNT(*) FROM "TEAMS" WHERE organization_id = $1)::int AS teams,
              (SELECT COUNT(*) FROM "INTERVENTIONS" WHERE organization_id = $1)::int AS interventions`,
      [org.id]);
    const blockers = [
      n.categories && `${n.categories} catégorie(s) à rattacher à un autre organisme`,
      n.users && `${n.users} compte(s) utilisateur à réaffecter ou désactiver`,
      n.teams && `${n.teams} équipe(s) à supprimer`,
      n.interventions && `${n.interventions} intervention(s) historisée(s) : un organisme qui a déjà traité des dossiers ne peut pas être supprimé`,
    ].filter(Boolean);
    if (blockers.length) throw new HttpError(409, `Suppression impossible : ${blockers.join(' ; ')}.`);
    await client.query('DELETE FROM "ORGANIZATIONS" WHERE id = $1', [org.id]);
    await audit(client, req.user.id, 'organization.delete', 'ORGANIZATIONS', org.id, { name: org.name });
  });
  res.status(204).end();
}));

router.get(
  '/moderation',
  [
    query('visibility').optional().isIn(['all', 'visible', 'hidden']),
    query('type').optional().isIn(['all', 'reports', 'images']),
    query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
    query('offset').optional().isInt({ min: 0 }).toInt(),
  ],
  validate,
  wrap(async (req, res) => {
    const visibility = req.query.visibility || 'all';
    const type = req.query.type || 'all';
    const limit = req.query.limit || 20;
    const offset = req.query.offset || 0;
    const vis = (alias) => (visibility === 'hidden' ? `${alias}.is_hidden` : visibility === 'visible' ? `NOT ${alias}.is_hidden` : 'TRUE');
    const parts = [];
    if (type !== 'images') {
      parts.push(`SELECT 'report' AS kind, r.id, r.id AS report_id, r.reference, r.title, left(r.description, 240) AS excerpt,
                         NULL::text AS context, r.is_hidden, r.hidden_reason, r.hidden_at, r.created_at
                    FROM "REPORTS" r WHERE ${vis('r')}`);
    }
    if (type !== 'reports') {
      // Les photos de contestation ne sont jamais publiques : elles ne sont pas modérables.
      parts.push(`SELECT 'image' AS kind, i.id, COALESCE(i.report_id, iv.report_id) AS report_id, rr.reference, rr.title, NULL AS excerpt,
                         i.context::text AS context, i.is_hidden, i.hidden_reason, i.hidden_at, i.created_at
                    FROM "REPORT_IMAGES" i
                    LEFT JOIN "INTERVENTIONS" iv ON iv.id = i.intervention_id
                    LEFT JOIN "REPORTS" rr ON rr.id = COALESCE(i.report_id, iv.report_id)
                   WHERE i.context <> 'Contestation' AND i.mime_type IS DISTINCT FROM 'application/pdf' AND ${vis('i')}`);
    }
    const union = parts.join(' UNION ALL ');
    const { rows } = await db.query(
      `SELECT q.*, COUNT(*) OVER ()::int AS total_count FROM (${union}) q
        ORDER BY q.created_at DESC, q.kind, q.id DESC LIMIT $1 OFFSET $2`,
      [limit, offset]);
    const total = rows[0]?.total_count ?? (offset ? (await db.query(`SELECT COUNT(*)::int AS n FROM (${union}) q`)).rows[0].n : 0);
    res.json({
      total, limit, offset,
      items: rows.map(({ total_count: _t, ...it }) => ({ ...it, url: it.kind === 'image' ? `/api/images/${it.id}` : null })),
    });
  })
);

const moderationRules = [
  idParam,
  body('action').isIn(['hide', 'restore']).withMessage('Action inconnue.'),
  body('reason').optional({ values: 'falsy' }).trim().isLength({ max: 500 }).withMessage('Motif : 500 caractères maximum.'),
];

function moderate(table) {
  return wrap(async (req, res) => {
    const { action, reason } = req.body;
    if (action === 'hide' && !reason) throw new HttpError(400, 'Un motif est obligatoire pour masquer un contenu.');
    const out = await db.tx(async (client) => {
      const sql = table === 'REPORTS'
        ? 'SELECT id, reference, user_id AS author_id, is_hidden, id AS report_id FROM "REPORTS" WHERE id = $1 FOR UPDATE'
        : `SELECT i.id, r.reference, i.uploaded_by AS author_id, i.is_hidden, COALESCE(i.report_id, iv.report_id) AS report_id
             FROM "REPORT_IMAGES" i
             LEFT JOIN "INTERVENTIONS" iv ON iv.id = i.intervention_id
             LEFT JOIN "REPORTS" r ON r.id = COALESCE(i.report_id, iv.report_id)
            WHERE i.id = $1 FOR UPDATE OF i`;
      const item = (await client.query(sql, [req.params.id])).rows[0];
      if (!item) throw new HttpError(404, 'Contenu introuvable.');
      const hide = action === 'hide';
      if (item.is_hidden === hide) throw new HttpError(409, hide ? 'Ce contenu est déjà masqué.' : 'Ce contenu est déjà visible.');
      const { rows } = await client.query(
        `UPDATE "${table}" SET is_hidden = $2, hidden_reason = $3, hidden_by = $4, hidden_at = $5 WHERE id = $1
         RETURNING id, is_hidden, hidden_reason, hidden_at`,
        [item.id, hide, hide ? reason : null, hide ? req.user.id : null, hide ? new Date() : null]);
      const what = table === 'REPORTS' ? `Votre signalement ${item.reference}` : `Une photo de ${item.reference ?? 'votre dossier'}`;
      await notify(client, item.author_id, item.report_id, 'moderation', hide
        ? `${what} a été masqué(e) par la modération : ${reason}`
        : `${what} est de nouveau visible publiquement.`);
      await audit(client, req.user.id, `moderation.${action}`, table, item.id, hide ? { reason } : undefined);
      return rows[0];
    });
    res.json(out);
  });
}

router.post('/moderation/reports/:id', moderationRules, validate, moderate('REPORTS'));
router.post('/moderation/images/:id', moderationRules, validate, moderate('REPORT_IMAGES'));

router.get('/categories', wrap(async (_req, res) => {
  const { rows } = await db.query(
    `SELECT c.*, o.name AS organization_name FROM "CATEGORIES" c JOIN "ORGANIZATIONS" o ON o.id = c.organization_id ORDER BY o.name, c.label`);
  res.json(rows);
}));

router.post(
  '/categories',
  [
    body('label').trim().isLength({ min: 2, max: 255 }),
    body('organization_id').isInt({ min: 1 }).toInt(),
    body('description').optional({ values: 'falsy' }).trim(),
    body('severity_weight').optional().isFloat({ min: 0, max: 5 }).toFloat(),
    body('risk_weight').optional().isFloat({ min: 0, max: 5 }).toFloat(),
  ],
  validate,
  wrap(async (req, res) => {
    const b = req.body;
    try {
      const { rows } = await db.query(
        `INSERT INTO "CATEGORIES" (organization_id, label, description, severity_weight, risk_weight)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [b.organization_id, b.label, b.description || null, b.severity_weight ?? 2, b.risk_weight ?? 2]);
      res.status(201).json(rows[0]);
    } catch (err) {
      if (err.code === '23505') throw new HttpError(409, 'Cette catégorie existe déjà.');
      if (err.code === '23503') throw new HttpError(400, 'Organisme inconnu.');
      throw err;
    }
  })
);

router.patch(
  '/categories/:id',
  [
    idParam,
    body('organization_id').optional().isInt({ min: 1 }).toInt(),
    body('is_active').optional().isBoolean().toBoolean(),
    body('label').optional().trim().isLength({ min: 2, max: 255 }),
    body('severity_weight').optional().isFloat({ min: 0, max: 5 }).toFloat(),
    body('risk_weight').optional().isFloat({ min: 0, max: 5 }).toFloat(),
  ],
  validate,
  wrap(async (req, res) => {
    const b = req.body;
    const { rows } = await db.query(
      `UPDATE "CATEGORIES" SET organization_id = COALESCE($2, organization_id), is_active = COALESCE($3, is_active),
              label = COALESCE($4, label), severity_weight = COALESCE($5, severity_weight), risk_weight = COALESCE($6, risk_weight)
        WHERE id = $1 RETURNING *`,
      [req.params.id, b.organization_id ?? null, b.is_active ?? null, b.label ?? null, b.severity_weight ?? null, b.risk_weight ?? null]);
    if (!rows[0]) throw new HttpError(404, 'Catégorie introuvable.');
    if (b.severity_weight != null || b.risk_weight != null) await refreshOpenScores(db);
    res.json(rows[0]);
  })
);

router.get('/settings', wrap(async (_req, res) => {
  const { rows } = await db.query('SELECT key, value, updated_at FROM "SETTINGS" ORDER BY key');
  res.json(rows);
}));

const SETTING_RULES = {
  contest_delay_minutes: { test: (v) => /^\d+$/.test(v) && +v >= 1 && +v <= 525600, error: 'Nombre de minutes entre 1 et 525600.' },
  priority_weight_supports: { test: (v) => /^\d+(\.\d+)?$/.test(v) && +v <= 10, error: 'Poids entre 0 et 10.' },
  priority_weight_age: { test: (v) => /^\d+(\.\d+)?$/.test(v) && +v <= 10, error: 'Poids entre 0 et 10.' },
  email_notifications: { test: (v) => v === 'true' || v === 'false', error: 'Valeur attendue : true ou false.' },
};

router.put(
  '/settings/:key',
  [
    param('key').isIn(Object.keys(SETTING_RULES)),
    body('value').customSanitizer(String).custom((v, { req }) => {
      const rule = SETTING_RULES[req.params.key];
      if (rule && !rule.test(v)) throw new Error(rule.error);
      return true;
    }),
  ],
  validate,
  wrap(async (req, res) => {
    const row = await db.tx(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO "SETTINGS" (key, value, updated_by) VALUES ($1, $2, $3)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = CURRENT_TIMESTAMP
         RETURNING key, value, updated_at`,
        [req.params.key, req.body.value, req.user.id]);
      if (req.params.key.startsWith('priority_weight_')) await refreshOpenScores(client);
      await audit(client, req.user.id, 'setting.update', 'SETTINGS', null, { key: req.params.key, value: req.body.value });
      return rows[0];
    });
    res.json(row);
  })
);

router.get('/audit-logs', [query('limit').optional().isInt({ min: 1, max: 200 }).toInt()], validate, wrap(async (req, res) => {
  const { rows } = await db.query(
    `SELECT a.id, a.action, a.resource, a.resource_id, a.metadata, a.created_at, u.full_name AS actor
       FROM "AUDIT_LOGS" a LEFT JOIN "USERS" u ON u.id = a.actor_id ORDER BY a.created_at DESC, a.id DESC LIMIT $1`,
    [req.query.limit || 50]);
  res.json(rows);
}));

router.get('/dashboard', wrap(async (_req, res) => {
  const [s, u, c, m] = await Promise.all([
    db.query(`SELECT status, COUNT(*)::int AS n FROM "REPORTS" WHERE duplicate_of_id IS NULL GROUP BY status`),
    db.query(`SELECT role, COUNT(*)::int AS n FROM "USERS" GROUP BY role`),
    db.query(`SELECT COUNT(*)::int AS n FROM "CONTESTATIONS" WHERE decision IS NULL`),
    db.query(`SELECT (SELECT COUNT(*) FROM "REPORTS" WHERE is_hidden)::int + (SELECT COUNT(*) FROM "REPORT_IMAGES" WHERE is_hidden)::int AS n`),
  ]);
  res.json({
    signalements_par_statut: Object.fromEntries(s.rows.map((r) => [r.status, r.n])),
    utilisateurs_par_role: Object.fromEntries(u.rows.map((r) => [r.role, r.n])),
    contestations_a_examiner: c.rows[0].n,
    contenus_masques: m.rows[0].n,
  });
}));

router.get('/contestations', wrap(async (_req, res) => {
  const { rows } = await db.query(
    `SELECT k.id, r.reference AS report_reference, r.title, k.message, k.decision, k.decision_reason, k.escalated_to_admin, k.created_at
       FROM "CONTESTATIONS" k JOIN "REPORTS" r ON r.id = k.report_id
      WHERE k.escalated_to_admin AND k.decision IS NULL ORDER BY k.created_at`);
  res.json(rows);
}));

router.post(
  '/contestations/:id/decision',
  [idParam, body('decision').isIn(['Acceptée', 'Rejetée']), body('reason').trim().notEmpty()],
  validate,
  wrap(async (req, res) => {
    await db.tx(async (client) => {
      const k = (await client.query('SELECT * FROM "CONTESTATIONS" WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!k) throw new HttpError(404, 'Contestation introuvable.');
      if (!k.escalated_to_admin) throw new HttpError(409, 'Cette contestation n’a pas été portée devant l’administrateur.');
      await decideContestation(client, k, req.user, { decision: req.body.decision, reason: req.body.reason });
    });
    res.json({ ok: true });
  })
);

module.exports = router;
