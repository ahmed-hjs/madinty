// Slug d'URL pour /organismes/:slug : minuscules, sans accents, mots séparés par des tirets.
function slugify(text) {
  const slug = String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
  return slug || 'organisme';
}

// Premier slug libre : base, base-2, base-3… (excludeId : l'organisme en cours de modification).
async function uniqueSlug(client, name, excludeId = null) {
  const base = slugify(name);
  const { rows } = await client.query(
    `SELECT slug FROM "ORGANIZATIONS" WHERE (slug = $1 OR slug LIKE $1 || '-%') AND ($2::bigint IS NULL OR id <> $2)`,
    [base, excludeId]
  );
  const taken = new Set(rows.map((r) => r.slug));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

module.exports = { slugify, uniqueSlug };
