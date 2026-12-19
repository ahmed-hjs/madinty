// Une mission à faire compte pour moitié : planifiée, elle n'occupe pas encore l'équipe.
const LOAD_FORMULA = 'Charge = (missions en cours + ½ × missions à faire) ÷ nombre de membres';

function teamLoad({ en_cours = 0, a_faire = 0, members_count = 0 } = {}) {
  const members = Number(members_count) || 0;
  if (members <= 0) return null;
  return Math.round(((Number(en_cours) + Number(a_faire) / 2) / members) * 100);
}

module.exports = { teamLoad, LOAD_FORMULA };
