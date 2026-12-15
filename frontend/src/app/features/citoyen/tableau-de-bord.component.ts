import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { STATUSES, timeAgo, toStatusId } from '../../core/models/report.model';
import { AuthService } from '../../core/services/auth.service';
import { AppNotification, NotificationService } from '../../core/services/notification.service';
import { MineItem, ReportService } from '../../core/services/report.service';
import { apiErrorMessage } from '../../core/utils/errors';
import { SiteFooterComponent } from '../../shared/site-footer/site-footer.component';
import { SiteHeaderComponent } from '../../shared/site-header/site-header.component';

const DONE = ['Résolu', 'Clos', 'Rejeté'];

@Component({
  selector: 'app-tableau-de-bord',
  standalone: true,
  imports: [RouterLink, SiteHeaderComponent, SiteFooterComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './tableau-de-bord.component.html',
  styleUrl: './tableau-de-bord.component.scss',
})
export class TableauDeBordComponent {
  private readonly reports = inject(ReportService);
  private readonly notifications = inject(NotificationService);
  protected readonly auth = inject(AuthService);

  protected readonly mine = signal<MineItem[]>([]);
  protected readonly latestNotifs = signal<AppNotification[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);

  protected readonly toConfirm = computed(() =>
    this.mine().filter(
      (m) =>
        m.status === 'Résolu' &&
        !!m.contest_deadline &&
        new Date(m.contest_deadline).getTime() > Date.now() &&
        !m.contested,
    ),
  );

  protected readonly kpis = computed(() => {
    const list = this.mine();
    return [
      { label: 'Signalements', value: list.length },
      { label: 'En cours', value: list.filter((m) => !DONE.includes(m.status)).length },
      { label: 'À confirmer', value: this.toConfirm().length },
      { label: 'Clos', value: list.filter((m) => m.status === 'Clos').length },
    ];
  });

  protected readonly recent = computed(() => this.mine().slice(0, 4));
  protected readonly firstName = computed(() => this.auth.user()?.fullName.split(/\s+/)[0] ?? '');

  constructor() {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.reports.mine().subscribe({
      next: (list) => {
        this.mine.set(list);
        this.loading.set(false);
      },
      error: (e: HttpErrorResponse) => {
        this.error.set(apiErrorMessage(e, 'Impossible de charger votre tableau de bord.'));
        this.loading.set(false);
      },
    });
    this.notifications.list().subscribe({
      next: (res) => this.latestNotifs.set(res.items.slice(0, 3)),
      error: () => this.latestNotifs.set([]),
    });
  }

  protected daysLeft(m: MineItem): number {
    return Math.max(0, Math.ceil((new Date(m.contest_deadline ?? 0).getTime() - Date.now()) / 864e5));
  }

  protected statusId = (status: string) => toStatusId(status);
  protected label = (status: string) =>
    status === 'Rejeté' || status === 'Clos' ? status : STATUSES[toStatusId(status)].label;
  protected ago = timeAgo;
}
