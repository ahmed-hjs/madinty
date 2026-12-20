const { sendMail } = require('./mailer');

async function emailEnabled(client) {
  const { rows } = await client.query(`SELECT value FROM "SETTINGS" WHERE key = 'email_notifications'`);
  return rows[0]?.value === 'true';
}

// F-32 : copie par e-mail des notifications, si l'administrateur l'a activée.
async function mailCopies(client, userIds, content) {
  if (!userIds.length || !(await emailEnabled(client))) return;
  const { rows } = await client.query('SELECT email FROM "USERS" WHERE id = ANY($1::bigint[])', [userIds]);
  const link = `${process.env.FRONTEND_ORIGIN || 'http://localhost:4200'}/notifications`;
  for (const { email } of rows) {
    sendMail({ to: email, subject: 'MADINTY · Nouvelle notification', text: `${content}\n\nVoir vos notifications : ${link}` })
      .catch((e) => console.error('Envoi e-mail :', e.message));
  }
}

async function notify(client, userId, reportId, type, content) {
  if (!userId) return;
  await client.query(
    'INSERT INTO "NOTIFICATIONS" (user_id, report_id, type, content) VALUES ($1, $2, $3, $4)',
    [userId, reportId || null, type, content]
  );
  await mailCopies(client, [userId], content);
}

async function notifyOrganization(client, organizationId, reportId, type, content) {
  const { rows } = await client.query(
    `INSERT INTO "NOTIFICATIONS" (user_id, report_id, type, content)
     SELECT id, $2, $3, $4 FROM "USERS" WHERE organization_id = $1 AND role = 'Organisme' AND state = 'Actif'
     RETURNING user_id`,
    [organizationId, reportId, type, content]
  );
  await mailCopies(client, rows.map((r) => r.user_id), content);
}

module.exports = { notify, notifyOrganization };
