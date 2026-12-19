import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ModerationItem, ModerationPage, ModerationType, ModerationVisibility } from '../../core/models/admin.model';
import { AdminService } from '../../core/services/admin.service';
import { apiErrorMessage } from '../../core/utils/errors';
import { DialogDirective } from '../../shared/dialog/dialog.directive';
import { SecureSrcDirective } from '../../shared/secure-image/secure-src.directive';

const PAGE_SIZE = 12;

/** Administration › Modération (F-37, §11) : masquer ou rétablir signalements et photos, avec motif. */
@Component({
  selector: 'app-admin-moderation',
  standalone: true,
  imports: [DatePipe, FormsModule, RouterLink, DialogDirective, SecureSrcDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './admin-moderation.component.html',
  styleUrl: './admin-sections.scss',
})
export class AdminModerationComponent {
  readonly openAudit = output<void>();
  private readonly api = inject(AdminService);

  protected visibility: ModerationVisibility = 'all';
  protected type: ModerationType = 'all';
  protected readonly page = signal<ModerationPage | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);

  protected readonly preview = signal<ModerationItem | null>(null);
  protected readonly hiding = signal<ModerationItem | null>(null);
  protected reason = '';
  protected readonly formError = signal<string | null>(null);
  protected readonly busy = signal(false);

  protected readonly range = computed(() => {
    const p = this.page();
    if (!p || !p.total) return '';
    return `${p.offset + 1}–${Math.min(p.offset + p.items.length, p.total)} sur ${p.total}`;
  });

  constructor() {
    this.load(0);
  }

  protected load(offset = this.page()?.offset ?? 0): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.moderation(this.visibility, this.type, offset, PAGE_SIZE).subscribe({
      next: (p) => {
        this.page.set(p);
        this.loading.set(false);
      },
      error: (e: HttpErrorResponse) => {
        this.error.set(apiErrorMessage(e, 'Impossible de charger la file de modération.'));
        this.loading.set(false);
      },
    });
  }

  protected move(step: 1 | -1): void {
    const p = this.page();
    if (p) this.load(Math.max(0, p.offset + step * PAGE_SIZE));
  }

  protected label(item: ModerationItem): string {
    if (item.kind === 'report') return `Signalement ${item.reference}`;
    return `Photo (${item.context === 'Intervention' ? 'intervention' : 'signalement'}) · ${item.reference ?? '—'}`;
  }

  protected askHide(item: ModerationItem): void {
    this.reason = '';
    this.formError.set(null);
    this.preview.set(null);
    this.hiding.set(item);
  }

  protected confirmHide(): void {
    const item = this.hiding();
    if (!item || this.busy()) return;
    if (!this.reason.trim()) {
      this.formError.set('Indiquez le motif : il sera communiqué à l’auteur.');
      return;
    }
    this.act(item, 'hide', this.reason.trim(), () => this.hiding.set(null));
  }

  protected restore(item: ModerationItem): void {
    this.act(item, 'restore', undefined, () => this.preview.set(null));
  }

  private act(item: ModerationItem, action: 'hide' | 'restore', reason: string | undefined, done: () => void): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.formError.set(null);
    this.notice.set(null);
    this.api.moderate(item.kind, item.id, action, reason).subscribe({
      next: () => {
        this.busy.set(false);
        done();
        this.notice.set(`${this.label(item)} : ${action === 'hide' ? 'masqué' : 'rétabli'}. L’auteur a été notifié.`);
        this.load();
      },
      error: (e: HttpErrorResponse) => {
        this.busy.set(false);
        this.formError.set(apiErrorMessage(e));
        this.notice.set(apiErrorMessage(e));
      },
    });
  }
}
