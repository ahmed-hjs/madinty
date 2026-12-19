const router = require('express').Router();
const path = require('path');
const db = require('../config/db');
const { optionalAuth } = require('../middleware/auth');
const { HttpError, wrap } = require('../lib/http');
const { UPLOAD_DIR } = require('../lib/upload');

router.get('/:id', optionalAuth, wrap(async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) throw new HttpError(404, 'Image introuvable.');
  const { rows } = await db.query(
    `SELECT i.storage_path, i.mime_type, i.context, i.uploaded_by,
            (i.is_hidden OR COALESCE(r1.is_hidden, r2.is_hidden, r3.is_hidden, FALSE)) AS hidden,
            COALESCE(r1.user_id, r2.user_id, r3.user_id) AS report_author_id,
            COALESCE(c1.organization_id, c2.organization_id, c3.organization_id) AS organization_id
       FROM "REPORT_IMAGES" i
       LEFT JOIN "REPORTS" r1 ON r1.id = i.report_id
       LEFT JOIN "CATEGORIES" c1 ON c1.id = r1.category_id
       LEFT JOIN "INTERVENTIONS" iv ON iv.id = i.intervention_id
       LEFT JOIN "REPORTS" r2 ON r2.id = iv.report_id
       LEFT JOIN "CATEGORIES" c2 ON c2.id = r2.category_id
       LEFT JOIN "CONTESTATIONS" k ON k.id = i.contestation_id
       LEFT JOIN "REPORTS" r3 ON r3.id = k.report_id
       LEFT JOIN "CATEGORIES" c3 ON c3.id = r3.category_id
      WHERE i.id = $1`,
    [req.params.id]
  );
  const img = rows[0];
  if (!img) throw new HttpError(404, 'Image introuvable.');
  // Photo de contestation, ou photo masquée (directement ou via son signalement) :
  // réservée à l'administration, à l'organisme concerné, à la personne qui l'a envoyée et à l'auteur du dossier.
  if (img.context === 'Contestation' || img.hidden) {
    const u = req.user;
    const allowed = u && (u.role === 'Administrateur' || u.id === img.uploaded_by ||
      (img.hidden && u.id === img.report_author_id) ||
      (u.role === 'Organisme' && u.organization_id === img.organization_id));
    if (!allowed) throw new HttpError(404, 'Image introuvable.');
    res.set('Cache-Control', 'private, no-store');
  }
  res.type(img.mime_type || 'image/jpeg');
  res.sendFile(path.resolve(UPLOAD_DIR, path.basename(img.storage_path)));
}));

module.exports = router;
