let transport = null;

function getTransport() {
  if (!process.env.SMTP_HOST) return null;
  if (!transport) {
    const nodemailer = require('nodemailer');
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  }
  return transport;
}

// Sans SMTP_HOST, l'e-mail est écrit dans le journal du backend (mode développement).
async function sendMail({ to, subject, text, replyTo }) {
  const t = getTransport();
  if (!t) {
    console.log(`[DEV] E-mail à ${to} — ${subject}\n${text}`);
    return;
  }
  await t.sendMail({ from: process.env.SMTP_FROM || 'MADINTY <no-reply@madinty.tn>', to, subject, text, replyTo });
}

module.exports = { sendMail };
