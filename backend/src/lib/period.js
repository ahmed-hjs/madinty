const { HttpError } = require('./http');

const MAX_DAYS = 3 * 366;
const fmt = (d) => d.toISOString().slice(0, 10);

// Période des indicateurs : soit `months` (N derniers mois, 6 par défaut), soit `from`/`to` (dates ISO).
// `to` est inclusif : une date seule (AAAA-MM-JJ) couvre toute la journée.
function resolvePeriod({ months, from, to } = {}, now = new Date()) {
  if (from || to) {
    if (months) throw new HttpError(400, 'Choisissez soit « months », soit « from »/« to ».');
    if (!from || !to) throw new HttpError(400, 'Précisez à la fois « from » et « to ».');
    const start = new Date(from);
    const end = new Date(to);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw new HttpError(400, 'Dates invalides.');
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(to))) end.setUTCHours(23, 59, 59, 999);
    if (start > end) throw new HttpError(400, 'La date de début doit précéder la date de fin.');
    if ((end - start) / 864e5 > MAX_DAYS) throw new HttpError(400, 'Période limitée à 3 ans.');
    return { from: start, to: end, label: `du ${fmt(start)} au ${fmt(end)}` };
  }
  const n = months || 6;
  const start = new Date(now);
  start.setMonth(start.getMonth() - n);
  return { from: start, to: new Date(now), label: `${n} dernier${n > 1 ? 's' : ''} mois`, months: n };
}

module.exports = { resolvePeriod };
