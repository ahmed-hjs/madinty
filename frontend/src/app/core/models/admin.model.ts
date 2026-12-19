// Types de l'administration : organismes et modération.

export interface AdminOrganization {
  id: number;
  name: string;
  slug: string | null;
  type: string | null;
  description: string | null;
  public_email: string | null;
  public_phone: string | null;
  opening_hours: string | null;
  teams: number;
  categories: number;
  users: number;
  interventions: number;
}

export interface OrganizationPayload {
  name: string;
  type: string | null;
  description: string | null;
  public_email: string | null;
  public_phone: string | null;
  opening_hours: string | null;
}

export type ModerationVisibility = 'all' | 'visible' | 'hidden';
export type ModerationType = 'all' | 'reports' | 'images';

export interface ModerationItem {
  kind: 'report' | 'image';
  id: number;
  report_id: number | null;
  reference: string | null;
  title: string | null;
  excerpt: string | null;
  context: string | null;
  is_hidden: boolean;
  hidden_reason: string | null;
  hidden_at: string | null;
  created_at: string;
  url: string | null;
}

export interface ModerationPage {
  total: number;
  limit: number;
  offset: number;
  items: ModerationItem[];
}
