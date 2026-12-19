import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import type * as Leaflet from 'leaflet';
import { IndicatorFilters, OrganizationIndicators, REPORT_STATUS_VALUES } from '../../core/models/organisme.model';
import { OrganizationService } from '../../core/services/organization.service';
import { apiErrorMessage } from '../../core/utils/errors';
import { OSM_ATTRIBUTION, OSM_TILES, drawConcentration, weightForCount } from '../../shared/map/concentration';
import { SiteFooterComponent } from '../../shared/site-footer/site-footer.component';
import { SiteHeaderComponent } from '../../shared/site-header/site-header.component';
import { OrgNavComponent } from './org-nav.component';

const MONTH_CHOICES = [1, 3, 6, 12, 24];
const TUNIS: [number, number] = [36.8065, 10.1815];
const MONTH_LABEL = new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit' });

/** Lit les filtres dans l'URL (source de vérité) en ignorant les valeurs invalides. */
function parseFilters(p: ParamMap): IndicatorFilters {
  const int = (key: string) => {
    const n = Number(p.get(key));
    return Number.isInteger(n) && n > 0 ? n : undefined;
  };
  const date = (key: string) => (/^\d{4}-\d{2}-\d{2}$/.test(p.get(key) ?? '') ? p.get(key)! : undefined);
  const from = date('from');
  const to = date('to');
  const months = int('months');
  const status = p.get('status');
  return {
    ...(from && to ? { from, to } : { months: months && MONTH_CHOICES.includes(months) ? months : 6 }),
    category_id: int('category_id'),
    zone: int('zone'),
    status: status && (REPORT_STATUS_VALUES as readonly string[]).includes(status) ? status : undefined,
  };
}

/** Organisme › Indicateurs (F-34, F-35, F-15) : agrégats seulement, aucune donnée personnelle. */
@Component({
  selector: 'app-indicateurs',
  standalone: true,
  imports: [FormsModule, SiteHeaderComponent, SiteFooterComponent, OrgNavComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './indicateurs.component.html',
  styleUrl: './indicateurs.component.scss',
})
export class IndicateursComponent implements OnDestroy {
  private readonly api = inject(OrganizationService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  private readonly query = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  protected readonly filters = computed(() => parseFilters(this.query()));

  protected readonly data = signal<OrganizationIndicators | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);

  protected readonly monthChoices = MONTH_CHOICES;
  protected readonly statuses = REPORT_STATUS_VALUES;
  /** Choix de période dans le formulaire : nombre de mois ou « custom ». */
  protected periodChoice: number | 'custom' = 6;
  protected from = '';
  protected to = '';

  protected readonly monthMax = computed(() => Math.max(1, ...(this.data()?.par_mois ?? []).flatMap((m) => [m.recus, m.resolus])));
  protected readonly delayMax = computed(() => Math.max(1, ...(this.data()?.par_categorie ?? []).map((c) => c.delai_moyen_jours ?? 0)));
  protected readonly zoneMax = computed(() => Math.max(1, ...(this.data()?.par_zone ?? []).map((z) => z.total)));
  protected readonly filterSummary = computed(() => {
    const d = this.data();
    const f = this.filters();
    if (!d) return '';
    const parts = [
      f.category_id ? d.categories.find((c) => c.id === f.category_id)?.label : 'toutes catégories',
      f.zone ? d.zones.find((z) => z.id === f.zone)?.name : 'toutes zones',
      f.status ?? 'tous statuts',
    ];
    return parts.filter(Boolean).join(' · ');
  });

  private readonly mapEl = viewChild<ElementRef<HTMLDivElement>>('mapEl');
  private leaflet?: typeof Leaflet;
  private map?: Leaflet.Map;
  private layer?: Leaflet.LayerGroup;

  constructor() {
    effect(() => {
      const f = this.filters();
      untracked(() => {
        this.periodChoice = f.months ?? 'custom';
        this.from = f.from ?? '';
        this.to = f.to ?? '';
        this.load(f);
      });
    });
    effect(() => {
      const el = this.mapEl()?.nativeElement;
      const points = this.data()?.concentration;
      if (el && points) untracked(() => void this.renderMap(el, points));
    });
  }

  ngOnDestroy(): void {
    this.map?.remove();
  }

  protected load(filters = this.filters()): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.indicators(filters).subscribe({
      next: (d) => {
        this.data.set(d);
        this.loading.set(false);
      },
      error: (e: HttpErrorResponse) => {
        this.error.set(apiErrorMessage(e, 'Impossible de charger les indicateurs.'));
        this.loading.set(false);
      },
    });
  }

  /** Écrit les filtres dans l'URL ; le rechargement suit automatiquement. */
  protected apply(patch: Partial<Record<'category_id' | 'zone' | 'status', string | number | null>> = {}): void {
    const f = this.filters();
    const custom = this.periodChoice === 'custom';
    if (custom && (!this.from || !this.to)) return;
    const next = { category_id: f.category_id ?? null, zone: f.zone ?? null, status: f.status ?? null, ...patch };
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        months: custom ? null : this.periodChoice,
        from: custom ? this.from : null,
        to: custom ? this.to : null,
        category_id: next.category_id || null,
        zone: next.zone || null,
        status: next.status || null,
      },
    });
  }

  protected onPeriodChange(choice: number | 'custom'): void {
    this.periodChoice = choice;
    if (choice !== 'custom') this.apply();
  }

  protected reset(): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: {} });
  }

  protected monthLabel(mois: string): string {
    const [y, m] = mois.split('-').map(Number);
    return MONTH_LABEL.format(new Date(y, m - 1, 1));
  }

  protected pct(value: number | null, max: number): number {
    return value ? Math.max(2, Math.round((value / max) * 100)) : 0;
  }

  private async renderMap(el: HTMLDivElement, points: OrganizationIndicators['concentration']): Promise<void> {
    if (!this.leaflet) {
      // Leaflet n'est chargé que sur cette page (import dynamique).
      const mod = await import('leaflet');
      this.leaflet = ((mod as unknown as { default?: typeof Leaflet }).default ?? mod) as typeof Leaflet;
    }
    const L = this.leaflet;
    if (!this.map || this.map.getContainer() !== el) {
      this.map?.remove();
      this.map = L.map(el, { center: TUNIS, zoom: 12, scrollWheelZoom: false });
      L.tileLayer(OSM_TILES, { maxZoom: 19, attribution: OSM_ATTRIBUTION }).addTo(this.map);
      this.layer = L.layerGroup().addTo(this.map);
    }
    drawConcentration(L, this.layer!, points.map((p) => ({ lat: p.lat, lng: p.lng, weight: weightForCount(p.count) })), 2.6);
    if (points.length) {
      this.map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number])).pad(0.15), { maxZoom: 14 });
    } else {
      this.map.setView(TUNIS, 12);
    }
  }
}
