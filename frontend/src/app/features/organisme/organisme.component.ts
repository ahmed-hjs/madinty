import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { map } from 'rxjs';
import { API_ORIGIN } from '../../core/config/api.config';
import { apiErrorMessage } from '../../core/utils/errors';
import {
  OrganizationContestation,
  OrganizationIntervention,
  OrganizationInterventionDetail,
  OrganizationReport,
  OrganizationReportDetail,
  OrganizationReportList,
  OrganizationService,
  OrganizationTeam,
  OrganizationIndicators,
} from '../../core/services/organization.service';
import { toStatusId, timeAgo } from '../../core/models/report.model';
import { PossibleDuplicate } from '../../core/models/organisme.model';
import { DialogDirective } from '../../shared/dialog/dialog.directive';
import { SecureSrcDirective } from '../../shared/secure-image/secure-src.directive';
import { SecureOpenDirective } from '../../shared/secure-image/secure-open.directive';
import { SiteFooterComponent } from '../../shared/site-footer/site-footer.component';
import { SiteHeaderComponent } from '../../shared/site-header/site-header.component';
import { OrgNavComponent } from './org-nav.component';

type Tab = 'dashboard' | 'reports' | 'interventions' | 'contests';
const TABS: Tab[] = ['dashboard', 'reports', 'interventions', 'contests'];
const MERGED_FILTER = '__merged';
const EARLY_STATUSES = ['Soumis', 'En vérification', 'Accepté'];

interface MergeDraft {
  current: OrganizationReportDetail;
  candidate: PossibleDuplicate;
  targetId: number;
  comment: string;
}

@Component({
  selector: 'app-organisme',
  standalone: true,
  imports: [FormsModule, DatePipe, SiteHeaderComponent, SiteFooterComponent, OrgNavComponent, DialogDirective, SecureSrcDirective, SecureOpenDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './organisme.component.html',
  styleUrl: './organisme.component.scss',
})
export class OrganismeComponent {
  private readonly api = inject(OrganizationService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  // L'onglet suit l'URL (?tab=…) pour que le menu partagé et le bouton Retour fonctionnent.
  protected readonly tab = toSignal(
    this.route.queryParamMap.pipe(map((p) => (TABS.includes(p.get('tab') as Tab) ? (p.get('tab') as Tab) : 'dashboard'))),
    { initialValue: 'dashboard' as Tab },
  );
  protected readonly mergeDraft = signal<MergeDraft | null>(null);
  protected readonly mergedFilter = MERGED_FILTER;
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly reportList = signal<OrganizationReportList | null>(null);
  protected readonly reports = signal<OrganizationReport[]>([]);
  protected readonly selectedReport = signal<OrganizationReportDetail | null>(null);
  protected readonly teams = signal<OrganizationTeam[]>([]);
  protected readonly interventions = signal<OrganizationIntervention[]>([]);
  protected readonly selectedIntervention = signal<OrganizationInterventionDetail | null>(null);
  protected readonly contests = signal<OrganizationContestation[]>([]);
  protected readonly indicators = signal<OrganizationIndicators | null>(null);

  protected statusFilter = '';
  protected search = '';
  protected interventionFilter = '';
  protected contestFilter: 'a_examiner' | 'traitees' = 'a_examiner';
  protected priority = 'Moyenne';
  protected justification = '';
  protected rejectReason = 'Informations insuffisantes';
  protected decisionComment = '';
  protected assignTeamId: number | null = null;
  protected plannedDate = '';
  protected assignInstructions = '';

  protected readonly rejectionReasons = ['Hors compétence', 'Autre organisme concerné', 'Informations insuffisantes', 'Autre'];
  protected readonly priorities = ['Basse', 'Moyenne', 'Haute', 'Critique'];

  constructor() {
    this.load();
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => this.openFromUrl(params));
    effect(() => {
      this.tab();
      untracked(() => this.actionError.set(null));
    });
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    let pending = 5;
    const done = () => --pending === 0 && this.loading.set(false);
    const fail = (e: HttpErrorResponse) => {
      this.error.set(apiErrorMessage(e, 'Impossible de charger l’espace organisme.'));
      done();
    };
    this.api.reports().subscribe({ next: (v) => (this.reportList.set(v), this.reports.set(v.items), done()), error: fail });
    this.api.teams().subscribe({ next: (v) => (this.teams.set(v), done()), error: fail });
    this.api.interventions().subscribe({ next: (v) => (this.interventions.set(v), done()), error: fail });
    this.api.contestations('a_examiner').subscribe({ next: (v) => (this.contests.set(v), done()), error: fail });
    this.api.indicators({ months: 6 }).subscribe({ next: (v) => (this.indicators.set(v), done()), error: fail });
  }

  protected reloadReports(): void {
    const merged = this.statusFilter === MERGED_FILTER;
    this.api.reports(merged ? undefined : this.statusFilter || undefined, this.search || undefined, merged ? 'only' : undefined).subscribe({
      next: (v) => (this.reportList.set(v), this.reports.set(v.items)),
      error: (e: HttpErrorResponse) => this.actionError.set(apiErrorMessage(e)),
    });
  }

  protected openReport(report: Pick<OrganizationReport, 'id'>): void {
    this.actionError.set(null);
    this.api.report(report.id).subscribe({
      next: (v) => {
        this.selectedReport.set(v);
        this.priority = v.priority || 'Moyenne';
        this.assignTeamId = this.teams()[0]?.id ?? null;
        this.justification = '';
      },
      error: (e: HttpErrorResponse) => this.actionError.set(apiErrorMessage(e)),
    });
  }

  protected closeReport(): void {
    this.selectedReport.set(null);
    this.clearUrlParam('report');
  }

  // ?report=<id> ouvre un dossier, ?mission=<id du signalement> son intervention : liens des notifications.
  private openFromUrl(params: ParamMap): void {
    const reportId = Number(params.get('report'));
    if (reportId > 0) this.openReport({ id: reportId });
    const missionOf = Number(params.get('mission'));
    if (missionOf > 0) {
      this.api.interventions().subscribe({
        next: (list) => {
          const linked = list.filter((i) => i.report_id === missionOf);
          const target = linked.find((i) => i.status === 'À valider') ?? linked[0];
          if (target) this.openIntervention(target);
        },
        error: (e: HttpErrorResponse) => this.actionError.set(apiErrorMessage(e)),
      });
    }
  }

  private clearUrlParam(name: 'report' | 'mission'): void {
    if (!this.route.snapshot.queryParamMap.has(name)) return;
    void this.router.navigate([], { queryParams: { [name]: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  // Dossier principal proposé : celui déjà engagé, sinon le plus ancien.
  protected askMerge(candidate: PossibleDuplicate): void {
    const current = this.selectedReport();
    if (!current) return;
    const currentLocked = !EARLY_STATUSES.includes(current.status) || current.merged_reports.length > 0;
    const candidateLocked = !EARLY_STATUSES.includes(candidate.status);
    const targetId = currentLocked
      ? current.id
      : candidateLocked || candidate.created_at <= current.created_at ? candidate.id : current.id;
    this.actionError.set(null);
    this.mergeDraft.set({ current, candidate, targetId, comment: '' });
  }

  protected setMergeTarget(targetId: number): void {
    this.mergeDraft.update((d) => (d ? { ...d, targetId } : d));
  }

  protected setMergeComment(comment: string): void {
    this.mergeDraft.update((d) => (d ? { ...d, comment } : d));
  }

  protected confirmMerge(): void {
    const draft = this.mergeDraft();
    if (!draft || this.busy()) return;
    const dupId = draft.targetId === draft.current.id ? draft.candidate.id : draft.current.id;
    this.busy.set(true);
    this.actionError.set(null);
    this.api.merge(dupId, draft.targetId, draft.comment.trim()).subscribe({
      next: () => {
        this.busy.set(false);
        this.mergeDraft.set(null);
        this.openReport({ id: draft.current.id });
        this.reloadReports();
      },
      error: (e: HttpErrorResponse) => (this.actionError.set(apiErrorMessage(e)), this.busy.set(false)),
    });
  }

  protected dismissDuplicate(candidate: PossibleDuplicate): void {
    const current = this.selectedReport();
    if (!current || this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    this.api.notDuplicate(current.id, candidate.id).subscribe({
      next: () => {
        this.selectedReport.update((r) => (r ? { ...r, possible_duplicates: r.possible_duplicates.filter((d) => d.id !== candidate.id) } : r));
        this.busy.set(false);
      },
      error: (e: HttpErrorResponse) => (this.actionError.set(apiErrorMessage(e)), this.busy.set(false)),
    });
  }

  protected unmerge(): void {
    const current = this.selectedReport();
    if (!current || this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    this.api.unmerge(current.id).subscribe({
      next: () => {
        this.busy.set(false);
        this.openReport({ id: current.id });
        this.reloadReports();
      },
      error: (e: HttpErrorResponse) => (this.actionError.set(apiErrorMessage(e)), this.busy.set(false)),
    });
  }

  protected decideReport(action: 'verify' | 'accept' | 'reject'): void {
    const report = this.selectedReport();
    if (!report || this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    const payload = action === 'reject'
      ? { action, reason: this.rejectReason, comment: this.decisionComment }
      : { action, comment: this.decisionComment };
    this.api.decideReport(report.id, payload).subscribe({
      next: (v) => {
        this.selectedReport.update((r) => r ? { ...r, status: v.status } : r);
        this.reloadReports();
        this.busy.set(false);
      },
      error: (e: HttpErrorResponse) => (this.actionError.set(apiErrorMessage(e)), this.busy.set(false)),
    });
  }

  protected updatePriority(): void {
    const report = this.selectedReport();
    if (!report || !this.justification.trim() || this.busy()) return;
    this.busy.set(true);
    this.api.setPriority(report.id, this.priority, this.justification).subscribe({
      next: (v) => {
        this.selectedReport.update((r) => r ? { ...r, priority: v.priority } : r);
        this.reloadReports();
        this.busy.set(false);
      },
      error: (e: HttpErrorResponse) => (this.actionError.set(apiErrorMessage(e)), this.busy.set(false)),
    });
  }

  protected assignIntervention(): void {
    const report = this.selectedReport();
    if (!report || !this.assignTeamId || this.busy()) return;
    this.busy.set(true);
    this.api.createIntervention({
      report_id: report.id,
      team_id: this.assignTeamId,
      priority: this.priority,
      planned_date: this.plannedDate || undefined,
      instructions: this.assignInstructions || undefined,
    }).subscribe({
      next: () => {
        this.selectedReport.update((r) => r ? { ...r, status: 'Affecté' } : r);
        this.reloadReports();
        this.reloadInterventions();
        this.busy.set(false);
      },
      error: (e: HttpErrorResponse) => (this.actionError.set(apiErrorMessage(e)), this.busy.set(false)),
    });
  }

  protected reloadInterventions(): void {
    this.api.interventions(this.interventionFilter || undefined).subscribe({
      next: (v) => this.interventions.set(v),
      error: (e: HttpErrorResponse) => this.actionError.set(apiErrorMessage(e)),
    });
  }

  protected openIntervention(intervention: OrganizationIntervention): void {
    this.api.intervention(intervention.id).subscribe({
      next: (v) => this.selectedIntervention.set(v),
      error: (e: HttpErrorResponse) => this.actionError.set(apiErrorMessage(e)),
    });
  }

  protected interventionPhotos(i: OrganizationInterventionDetail) {
    return i.images.filter((image) => image.mime_type !== 'application/pdf');
  }

  protected interventionDocuments(i: OrganizationInterventionDetail) {
    return i.images.filter((image) => image.mime_type === 'application/pdf');
  }

  protected imageUrl(path: string): string {
    return path.startsWith('http') ? path : `${API_ORIGIN}${path}`;
  }

  protected closeIntervention(): void {
    this.selectedIntervention.set(null);
    this.clearUrlParam('mission');
  }

  protected validateIntervention(approve: boolean): void {
    const intervention = this.selectedIntervention();
    if (!intervention || this.busy()) return;
    this.busy.set(true);
    this.api.validateIntervention(intervention.id, {
      approve,
      comment: this.decisionComment || undefined,
      allow_without_photo: approve,
    }).subscribe({
      next: () => {
        this.selectedIntervention.update((v) => v ? { ...v, status: approve ? 'Terminée' : 'En cours' } : v);
        this.reloadInterventions();
        this.busy.set(false);
      },
      error: (e: HttpErrorResponse) => (this.actionError.set(apiErrorMessage(e)), this.busy.set(false)),
    });
  }

  protected reloadContests(): void {
    this.api.contestations(this.contestFilter).subscribe({
      next: (v) => this.contests.set(v),
      error: (e: HttpErrorResponse) => this.actionError.set(apiErrorMessage(e)),
    });
  }

  protected decideContestation(contest: OrganizationContestation, payload: { decision?: 'Acceptée' | 'Rejetée'; reason?: string; escalate?: boolean }): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    this.api.decideContestation(contest.id, payload).subscribe({
      next: () => (this.reloadContests(), this.busy.set(false)),
      error: (e: HttpErrorResponse) => (this.actionError.set(apiErrorMessage(e)), this.busy.set(false)),
    });
  }

  protected statusId = (status: string) => toStatusId(status);
  protected ago = timeAgo;
}
