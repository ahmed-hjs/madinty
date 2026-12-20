import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, shareReplay } from 'rxjs';
import { API_URL } from '../config/api.config';
import { AuthService } from './auth.service';
import {
  IndicatorFilters,
  LinkedReport,
  MergeResult,
  OrgIdentity,
  OrganizationIndicators,
  OrganizationTeam,
  PossibleDuplicate,
  TeamLead,
  TeamPayload,
} from '../models/organisme.model';

export type { OrganizationIndicators, OrganizationTeam } from '../models/organisme.model';

export interface OrganizationReport {
  id: number;
  reference: string;
  title: string;
  status: string;
  priority: string | null;
  priority_score: number | null;
  created_at: string;
  category_id: number;
  category_label: string;
  supports_count: number;
  is_hidden: boolean;
  duplicate_of_id: number | null;
  merged_into_reference: string | null;
}

export interface OrganizationReportList {
  items: OrganizationReport[];
  counts_by_status: Record<string, number>;
  merged_count: number;
}

export interface OrganizationReportDetail extends OrganizationReport {
  description: string;
  address: string | null;
  latitude: number | string;
  longitude: number | string;
  organization_name: string;
  rejection_reason: string | null;
  rejection_comment: string | null;
  supports_count: number;
  hidden_reason: string | null;
  images: { id: number; context: string; kind: string | null; url: string; is_hidden: boolean; hidden_reason: string | null }[];
  history: { old_status: string | null; new_status: string; comment: string | null; created_at: string; actor: string }[];
  possible_duplicates: PossibleDuplicate[];
  interventions: { id: number; reference: string; status: string }[];
  merged_into: LinkedReport | null;
  merged_reports: LinkedReport[];
}

export interface OrganizationIntervention {
  id: number;
  reference: string;
  status: string;
  priority: string | null;
  planned_date: string | null;
  report_id: number;
  report_reference: string;
  title: string;
  team_name: string | null;
}

export interface OrganizationInterventionDetail extends OrganizationIntervention {
  work_report: string | null;
  instructions: string | null;
  submitted_at: string | null;
  report: { title: string; address: string | null; description: string; category_label: string };
  images: { id: number; context: string; kind: string | null; url: string; mime_type?: string | null; size_bytes?: number | null }[];
  history: { old_status: string | null; new_status: string; comment: string | null; created_at: string }[];
}

export interface OrganizationContestation {
  id: number;
  report_id: number;
  report_reference: string;
  title: string;
  message: string;
  decision: 'Acceptée' | 'Rejetée' | null;
  decision_reason: string | null;
  escalated_to_admin: boolean;
  created_at: string;
  work_report: string | null;
  images: { id: number; url: string }[];
}

@Injectable({ providedIn: 'root' })
export class OrganizationService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_URL}/organisme`;
  private readonly auth = inject(AuthService);
  private me$?: Observable<OrgIdentity>;
  private meToken: string | null = null;

  // Mise en cache pour éviter une requête à chaque changement de page.
  me(): Observable<OrgIdentity> {
    const token = this.auth.token();
    if (!this.me$ || token !== this.meToken) {
      this.meToken = token;
      this.me$ = this.http.get<OrgIdentity>(`${this.base}/me`).pipe(shareReplay({ bufferSize: 1, refCount: false }));
    }
    return this.me$;
  }

  reports(status?: string, q?: string, merged?: 'only'): Observable<OrganizationReportList> {
    let params = new HttpParams();
    if (status) params = params.set('status', status);
    if (q) params = params.set('q', q);
    if (merged) params = params.set('merged', merged);
    return this.http.get<OrganizationReportList>(`${this.base}/reports`, { params });
  }

  merge(id: number, targetId: number, comment?: string): Observable<MergeResult> {
    return this.http.post<MergeResult>(`${this.base}/reports/${id}/merge`, { target_id: targetId, comment: comment || undefined });
  }

  unmerge(id: number, comment?: string): Observable<{ id: number; status: string }> {
    return this.http.post<{ id: number; status: string }>(`${this.base}/reports/${id}/unmerge`, { comment: comment || undefined });
  }

  notDuplicate(id: number, otherId: number): Observable<{ ok: boolean }> {
    return this.http.post<{ ok: boolean }>(`${this.base}/reports/${id}/not-duplicate`, { other_id: otherId });
  }

  report(id: number): Observable<OrganizationReportDetail> {
    return this.http.get<OrganizationReportDetail>(`${this.base}/reports/${id}`);
  }

  decideReport(id: number, payload: { action: 'verify' | 'accept' | 'reject'; reason?: string; comment?: string }): Observable<{ status: string }> {
    return this.http.post<{ status: string }>(`${this.base}/reports/${id}/decision`, payload);
  }

  setPriority(id: number, priority: string, justification: string): Observable<{ priority: string }> {
    return this.http.post<{ priority: string }>(`${this.base}/reports/${id}/priority`, { priority, justification });
  }

  teams(): Observable<OrganizationTeam[]> {
    return this.http.get<OrganizationTeam[]>(`${this.base}/teams`);
  }

  teamLeads(): Observable<TeamLead[]> {
    return this.http.get<TeamLead[]>(`${this.base}/team-leads`);
  }

  createTeam(payload: TeamPayload): Observable<unknown> {
    return this.http.post(`${this.base}/teams`, payload);
  }

  updateTeam(id: number, payload: Partial<TeamPayload>): Observable<unknown> {
    return this.http.patch(`${this.base}/teams/${id}`, payload);
  }

  deleteTeam(id: number): Observable<unknown> {
    return this.http.delete(`${this.base}/teams/${id}`);
  }

  interventions(status?: string, teamId?: number): Observable<OrganizationIntervention[]> {
    let params = new HttpParams();
    if (status) params = params.set('status', status);
    if (teamId) params = params.set('team_id', teamId);
    return this.http.get<OrganizationIntervention[]>(`${this.base}/interventions`, { params });
  }

  intervention(id: number): Observable<OrganizationInterventionDetail> {
    return this.http.get<OrganizationInterventionDetail>(`${this.base}/interventions/${id}`);
  }

  createIntervention(payload: {
    report_id: number;
    team_id: number;
    lead_id?: number;
    priority?: string;
    planned_date?: string;
    instructions?: string;
  }): Observable<OrganizationIntervention> {
    return this.http.post<OrganizationIntervention>(`${this.base}/interventions`, payload);
  }

  validateIntervention(id: number, payload: { approve: boolean; comment?: string; allow_without_photo?: boolean }): Observable<unknown> {
    return this.http.post(`${this.base}/interventions/${id}/validate`, payload);
  }

  contestations(state: 'a_examiner' | 'traitees'): Observable<OrganizationContestation[]> {
    const params = new HttpParams().set('state', state);
    return this.http.get<OrganizationContestation[]>(`${this.base}/contestations`, { params });
  }

  decideContestation(id: number, payload: { decision?: 'Acceptée' | 'Rejetée'; reason?: string; escalate?: boolean }): Observable<{ ok: boolean }> {
    return this.http.post<{ ok: boolean }>(`${this.base}/contestations/${id}/decision`, payload);
  }

  indicators(filters: IndicatorFilters = { months: 6 }): Observable<OrganizationIndicators> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
    }
    return this.http.get<OrganizationIndicators>(`${this.base}/indicators`, { params });
  }
}
