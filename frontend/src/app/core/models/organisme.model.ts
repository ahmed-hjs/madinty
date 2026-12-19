// Types de l'espace organisme : doublons, équipes, indicateurs.

export interface OrgIdentity {
  id: number;
  name: string;
  slug: string | null;
}

export interface PossibleDuplicate {
  id: number;
  reference: string;
  title: string;
  status: string;
  created_at: string;
  distance_m: number;
}

export interface LinkedReport {
  id: number;
  reference: string;
  title: string;
  status: string;
  created_at?: string;
}

export interface MergeResult {
  id: number;
  reference: string;
  duplicate_of_id: number;
  target_reference: string;
}

export interface OrganizationTeam {
  id: number;
  name: string;
  domain: string | null;
  members_count: number;
  lead_id: number | null;
  lead_name: string | null;
  en_cours: number;
  a_faire: number;
  a_valider: number;
  terminees: number;
  /** Pourcentage, ou null si l'équipe n'a aucun membre déclaré. */
  charge: number | null;
  charge_formula: string;
}

export interface TeamLead {
  id: number;
  full_name: string;
}

export interface TeamPayload {
  name: string;
  domain: string | null;
  lead_id: number | null;
  members_count: number;
}

export interface IndicatorFilters {
  months?: number;
  from?: string;
  to?: string;
  category_id?: number;
  status?: string;
  zone?: number;
}

export interface OrganizationIndicators {
  perimetre: string;
  periode: string;
  periode_debut: string;
  periode_fin: string;
  filtres: { category_id: number | null; status: string | null; zone: number | null };
  total: number;
  a_examiner: number;
  en_cours: number;
  en_attente: number;
  resolus: number;
  taux_resolution: number;
  delai_moyen_jours: number | null;
  delai_median_jours: number | null;
  contestations: number;
  taux_contestation: number;
  par_mois: { mois: string; recus: number; resolus: number }[];
  par_categorie: { category_id: number; label: string; total: number; resolus: number; delai_moyen_jours: number | null }[];
  par_zone: { zone_id: number | null; name: string; total: number; resolus: number; en_attente: number }[];
  concentration: { lat: number; lng: number; count: number }[];
  zones: { id: number; name: string }[];
  categories: { id: number; label: string }[];
  note: string;
}

export const REPORT_STATUS_VALUES = [
  'Soumis',
  'En vérification',
  'Accepté',
  'Affecté',
  'En cours',
  'Résolu',
  'Clos',
  'Rejeté',
] as const;
