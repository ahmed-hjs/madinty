import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AdminOrganization, OrganizationPayload } from '../../core/models/admin.model';
import { AdminService } from '../../core/services/admin.service';
import { apiErrorMessage } from '../../core/utils/errors';
import { DialogDirective } from '../../shared/dialog/dialog.directive';

type Draft = OrganizationPayload & { id: number | null };
const EMPTY: Draft = { id: null, name: '', type: '', description: '', public_email: '', public_phone: '', opening_hours: '' };

/** Administration › Organismes (F-36) : création, modification, suppression contrôlée. */
@Component({
  selector: 'app-admin-organizations',
  standalone: true,
  imports: [FormsModule, RouterLink, DialogDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './admin-organizations.component.html',
  styleUrl: './admin-sections.scss',
})
export class AdminOrganizationsComponent {
  readonly organizations = input.required<AdminOrganization[]>();
  readonly changed = output<string>();
  private readonly api = inject(AdminService);

  protected readonly draft = signal<Draft | null>(null);
  protected readonly deleting = signal<AdminOrganization | null>(null);
  protected readonly formError = signal<string | null>(null);
  protected readonly busy = signal(false);

  protected openCreate(): void {
    this.formError.set(null);
    this.draft.set({ ...EMPTY });
  }

  protected openEdit(o: AdminOrganization): void {
    this.formError.set(null);
    this.draft.set({
      id: o.id,
      name: o.name,
      type: o.type ?? '',
      description: o.description ?? '',
      public_email: o.public_email ?? '',
      public_phone: o.public_phone ?? '',
      opening_hours: o.opening_hours ?? '',
    });
  }

  protected patch(p: Partial<Draft>): void {
    this.draft.update((d) => (d ? { ...d, ...p } : d));
  }

  protected save(): void {
    const d = this.draft();
    if (!d || this.busy()) return;
    if (d.name.trim().length < 2) {
      this.formError.set('Le nom doit contenir au moins 2 caractères.');
      return;
    }
    const clean = (v: string | null) => (v ?? '').trim() || null;
    const payload: OrganizationPayload = {
      name: d.name.trim(),
      type: clean(d.type),
      description: clean(d.description),
      public_email: clean(d.public_email),
      public_phone: clean(d.public_phone),
      opening_hours: clean(d.opening_hours),
    };
    this.busy.set(true);
    this.formError.set(null);
    const request = d.id ? this.api.updateOrganization(d.id, payload) : this.api.createOrganization(payload);
    request.subscribe({
      next: (o) => {
        this.busy.set(false);
        this.draft.set(null);
        this.changed.emit(d.id ? `L’organisme « ${o.name} » a été modifié.` : `L’organisme « ${o.name} » a été créé (page publique : /organismes/${o.slug}).`);
      },
      error: (e: HttpErrorResponse) => {
        this.busy.set(false);
        this.formError.set(apiErrorMessage(e));
      },
    });
  }

  protected askDelete(o: AdminOrganization): void {
    this.formError.set(null);
    this.deleting.set(o);
  }

  protected confirmDelete(): void {
    const o = this.deleting();
    if (!o || this.busy()) return;
    this.busy.set(true);
    this.formError.set(null);
    this.api.deleteOrganization(o.id).subscribe({
      next: () => {
        this.busy.set(false);
        this.deleting.set(null);
        this.changed.emit(`L’organisme « ${o.name} » a été supprimé.`);
      },
      error: (e: HttpErrorResponse) => {
        this.busy.set(false);
        this.formError.set(apiErrorMessage(e));
      },
    });
  }
}
