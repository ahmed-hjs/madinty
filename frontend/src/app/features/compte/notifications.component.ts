import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { timeAgo } from '../../core/models/report.model';
import { AuthService } from '../../core/services/auth.service';
import { AppNotification, NotificationService } from '../../core/services/notification.service';
import { apiErrorMessage } from '../../core/utils/errors';
import { SiteFooterComponent } from '../../shared/site-footer/site-footer.component';
import { SiteHeaderComponent } from '../../shared/site-header/site-header.component';

const TYPE_LABEL: Record<string, string> = {
  affectation: 'Nouvelle mission',
  cloture: 'Dossier clos',
  contestation: 'Contestation',
  nouveau_signalement: 'Nouveau signalement',
  rappel: 'Rappel',
  rejet: 'Signalement rejeté',
  renvoi: 'Mission renvoyée',
  reouverture: 'Dossier rouvert',
  resolution: 'Résolution à confirmer',
  soutien: 'Nouveau soutien',
  statut: 'Changement de statut',
  validation: 'Intervention à valider',
};

@Component({
  selector: 'app-notifications',
  standalone: true,
  imports: [SiteHeaderComponent, SiteFooterComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './notifications.component.html',
  styleUrl: './compte.scss',
})
export class NotificationsComponent {
  private readonly api = inject(NotificationService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly items = signal<AppNotification[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly onlyUnread = signal(false);
  protected readonly unread = this.api.unread;
  protected readonly visible = computed(() =>
    this.onlyUnread() ? this.items().filter((n) => !n.is_read) : this.items(),
  );
  protected readonly ago = timeAgo;

  constructor() {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.list().subscribe({
      next: (res) => {
        this.items.set(res.items);
        this.loading.set(false);
      },
      error: (e: HttpErrorResponse) => {
        this.error.set(apiErrorMessage(e, 'Impossible de charger vos notifications.'));
        this.loading.set(false);
      },
    });
  }

  protected typeLabel(type: string): string {
    return TYPE_LABEL[type] ?? 'Information';
  }

  protected markAll(): void {
    this.api.markAllRead().subscribe({
      next: () => this.items.update((list) => list.map((n) => ({ ...n, is_read: true }))),
      error: (e: HttpErrorResponse) => this.error.set(apiErrorMessage(e)),
    });
  }

  protected open(n: AppNotification): void {
    if (!n.is_read) {
      this.api.markRead(n.id).subscribe();
      this.items.update((list) => list.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)));
    }
    const target = this.targetFor(n);
    if (target) void this.router.navigate(target.path, { fragment: target.fragment, queryParams: target.queryParams });
  }

  private targetFor(n: AppNotification): { path: string[]; fragment?: string; queryParams?: Record<string, string | number> } | null {
    switch (this.auth.user()?.role) {
      case 'citizen':
        if (!n.report_reference) return null;
        return {
          path: ['/signalements', n.report_reference],
          fragment: n.type === 'rappel' || n.type === 'resolution' ? 'verification' : undefined,
        };
      case 'team_lead':
        return { path: ['/terrain'] };
      case 'organization':
        if (n.type === 'contestation') return { path: ['/organisme'], queryParams: { tab: 'contests' } };
        if (n.report_id && n.type === 'validation') {
          return { path: ['/organisme'], queryParams: { tab: 'interventions', mission: n.report_id } };
        }
        if (n.report_id) return { path: ['/organisme'], queryParams: { tab: 'reports', report: n.report_id } };
        return { path: ['/organisme'] };
      case 'admin':
        return { path: ['/admin'] };
      default:
        return null;
    }
  }
}
