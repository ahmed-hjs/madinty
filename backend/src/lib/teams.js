// Taux de charge d'une équipe (affiché en infobulle dans l'espace organisme) :
//   charge = (missions en cours + ½ × missions à faire) ÷ nombre de membres
// Une mission en cours mobilise une personne ; une mission à faire compte pour moitié
// (elle est planifiée mais n'occupe pas encore l'équipe). 100 % = un membre par mission
// en cours ; au-delà, l'équipe est en surcharge. Sans membre déclaré, la charge est inconnue (null).
const LOAD_FORMULA = 'Charge = (missions en cours + ½ × missions à faire) ÷ nombre de membres';

function teamLoad({ en_cours = 0, a_faire = 0, members_count = 0 } = {}) {
  const members = Number(members_count) || 0;
  if (members <= 0) return null;
  return Math.round(((Number(en_cours) + Number(a_faire) / 2) / members) * 100);
}

module.exports = { teamLoad, LOAD_FORMULA };
