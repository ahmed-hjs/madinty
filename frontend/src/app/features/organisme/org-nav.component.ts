import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, of } from 'rxjs';
import { OrganizationService } from '../../core/services/organization.service';

export type OrgSection = 'dashboard' | 'reports' | 'interventions' | 'contests' | 'teams' | 'indicators';

interface NavItem {
  id: OrgSection;
  label: string;
  link: string;
  tab?: string;
}

/** Menu de l'espace organisme, partagé par /organisme, /organisme/equipes et /organisme/indicateurs. */
@Component({
  selector: 'app-org-nav',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="org-nav" aria-label="Sections de l’espace organisme">
      @for (item of items; track item.id) {
        <a
          [routerLink]="item.link"
          [queryParams]="item.tab ? { tab: item.tab } : null"
          [class.on]="active() === item.id"
          [attr.aria-current]="active() === item.id ? 'page' : null"
          >{{ item.label }}</a
        >
      }
      @if (identity()?.slug; as slug) {
        <a [routerLink]="['/organismes', slug]">Page publique <span aria-hidden="true">↗</span></a>
      }
    </nav>
  `,
  styles: `
    .org-nav { display: flex; gap: 8px; margin: 22px 0 16px; padding-bottom: 4px; overflow-x: auto; }
    a { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 18px; border: 0.5px solid var(--glass-border);
      border-radius: 999px; background: var(--glass-control); color: var(--text); font: 600 14px/1 var(--font); white-space: nowrap; text-decoration: none; }
    a.on { border-color: var(--blue); background: var(--tint-blue-bg); color: var(--link); }
    a:hover { background: var(--glass-hover); }
  `,
})
export class OrgNavComponent {
  readonly active = input.required<OrgSection>();
  protected readonly identity = toSignal(inject(OrganizationService).me().pipe(catchError(() => of(null))), { initialValue: null });

  protected readonly items: NavItem[] = [
    { id: 'dashboard', label: 'Tableau de bord', link: '/organisme' },
    { id: 'reports', label: 'Signalements', link: '/organisme', tab: 'reports' },
    { id: 'interventions', label: 'Interventions', link: '/organisme', tab: 'interventions' },
    { id: 'contests', label: 'Contestations', link: '/organisme', tab: 'contests' },
    { id: 'teams', label: 'Équipes', link: '/organisme/equipes' },
    { id: 'indicators', label: 'Indicateurs', link: '/organisme/indicateurs' },
  ];
}
