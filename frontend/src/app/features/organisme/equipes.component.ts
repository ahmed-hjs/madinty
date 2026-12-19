import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { OrganizationTeam, TeamLead, TeamPayload } from '../../core/models/organisme.model';
import { toStatusId } from '../../core/models/report.model';
import { OrganizationIntervention, OrganizationService } from '../../core/services/organization.service';
import { apiErrorMessage } from '../../core/utils/errors';
import { DialogDirective } from '../../shared/dialog/dialog.directive';
import { SiteFooterComponent } from '../../shared/site-footer/site-footer.component';
import { SiteHeaderComponent } from '../../shared/site-header/site-header.component';
import { OrgNavComponent } from './org-nav.component';

interface TeamDraft extends TeamPayload {
  id: number | null;
}

/** Organisme › Équipes (F-24, F-25) : cartes d'équipe, charge, missions, création et modification. */
@Component({
  selector: 'app-equipes',
  standalone: true,
  imports: [DatePipe, FormsModule, SiteHeaderComponent, SiteFooterComponent, OrgNavComponent, DialogDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './equipes.component.html',
  styleUrl: './equipes.component.scss',
})
export class EquipesComponent {
  private readonly api = inject(OrganizationService);

  protected readonly teams = signal<OrganizationTeam[]>([]);
  protected readonly leads = signal<TeamLead[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);

  protected readonly selected = signal<OrganizationTeam | null>(null);
  protected readonly missions = signal<OrganizationIntervention[] | null>(null);
  protected readonly missionsError = signal<string | null>(null);

  protected readonly draft = signal<TeamDraft | null>(null);
  protected readonly confirmDelete = signal(false);
  protected readonly formError = signal<string | null>(null);
  protected readonly busy = signal(false);

  constructor() {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.teams().subscribe({
      next: (teams) => {
        this.teams.set(teams);
        const current = this.selected();
        if (current) this.selected.set(teams.find((t) => t.id === current.id) ?? null);
        this.loading.set(false);
      },
      error: (e: HttpErrorResponse) => {
        this.error.set(apiErrorMessage(e, 'Impossible de charger les équipes.'));
        this.loading.set(false);
      },
    });
    this.api.teamLeads().subscribe({ next: (l) => this.leads.set(l), error: () => this.leads.set([]) });
  }

  protected showMissions(team: OrganizationTeam): void {
    this.selected.set(team);
    this.missions.set(null);
    this.missionsError.set(null);
    this.api.interventions(undefined, team.id).subscribe({
      next: (list) => this.missions.set(list),
      error: (e: HttpErrorResponse) => this.missionsError.set(apiErrorMessage(e, 'Impossible de charger les missions.')),
    });
    setTimeout(() => document.getElementById('missions')?.focus());
  }

  protected openCreate(): void {
    this.formError.set(null);
    this.confirmDelete.set(false);
    this.draft.set({ id: null, name: '', domain: '', lead_id: null, members_count: 0 });
  }

  protected openEdit(team: OrganizationTeam): void {
    this.formError.set(null);
    this.confirmDelete.set(false);
    this.draft.set({ id: team.id, name: team.name, domain: team.domain ?? '', lead_id: team.lead_id, members_count: team.members_count });
  }

  protected closeDraft(): void {
    this.draft.set(null);
  }

  protected patchDraft(patch: Partial<TeamDraft>): void {
    this.draft.update((d) => (d ? { ...d, ...patch } : d));
  }

  protected save(): void {
    const d = this.draft();
    if (!d || this.busy()) return;
    if (d.name.trim().length < 2) {
      this.formError.set('Le nom de l’équipe doit contenir au moins 2 caractères.');
      return;
    }
    const payload: TeamPayload = {
      name: d.name.trim(),
      domain: d.domain?.trim() || null,
      lead_id: d.lead_id || null,
      members_count: Number(d.members_count) || 0,
    };
    this.busy.set(true);
    this.formError.set(null);
    const request = d.id ? this.api.updateTeam(d.id, payload) : this.api.createTeam(payload);
    request.subscribe({
      next: () => {
        this.busy.set(false);
        this.draft.set(null);
        this.notice.set(d.id ? `L’équipe « ${payload.name} » a été modifiée.` : `L’équipe « ${payload.name} » a été créée.`);
        this.load();
      },
      error: (e: HttpErrorResponse) => {
        this.busy.set(false);
        this.formError.set(apiErrorMessage(e));
      },
    });
  }

  protected remove(): void {
    const d = this.draft();
    if (!d?.id || this.busy()) return;
    this.busy.set(true);
    this.formError.set(null);
    this.api.deleteTeam(d.id).subscribe({
      next: () => {
        this.busy.set(false);
        this.draft.set(null);
        if (this.selected()?.id === d.id) this.selected.set(null);
        this.notice.set(`L’équipe « ${d.name} » a été supprimée.`);
        this.load();
      },
      error: (e: HttpErrorResponse) => {
        this.busy.set(false);
        this.confirmDelete.set(false);
        this.formError.set(apiErrorMessage(e));
      },
    });
  }

  protected loadLevel(charge: number | null): 'low' | 'mid' | 'high' {
    if (charge === null || charge < 60) return 'low';
    return charge <= 90 ? 'mid' : 'high';
  }

  protected statusId = (status: string) => toStatusId(status);
}
