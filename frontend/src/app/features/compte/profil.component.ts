import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ROLE_LABEL } from '../../core/models/auth.model';
import { AuthService } from '../../core/services/auth.service';
import { apiErrorMessage } from '../../core/utils/errors';
import { passwordsMatch, strongPassword } from '../../core/utils/validators';
import { PasswordStrengthComponent } from '../../shared/password-strength/password-strength.component';
import { SiteFooterComponent } from '../../shared/site-footer/site-footer.component';
import { SiteHeaderComponent } from '../../shared/site-header/site-header.component';

@Component({
  selector: 'app-profil',
  standalone: true,
  imports: [ReactiveFormsModule, SiteHeaderComponent, SiteFooterComponent, PasswordStrengthComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './profil.component.html',
  styleUrl: './compte.scss',
})
export class ProfilComponent {
  protected readonly auth = inject(AuthService);
  private readonly fb = inject(FormBuilder).nonNullable;

  protected readonly roleLabel = ROLE_LABEL;
  protected readonly infoBusy = signal(false);
  protected readonly infoMessage = signal<string | null>(null);
  protected readonly infoError = signal<string | null>(null);
  protected readonly pwBusy = signal(false);
  protected readonly pwMessage = signal<string | null>(null);
  protected readonly pwError = signal<string | null>(null);

  protected readonly infoForm = this.fb.group({
    fullName: [this.auth.user()?.fullName ?? '', [Validators.required, Validators.minLength(2), Validators.maxLength(255)]],
  });

  protected readonly pwForm = this.fb.group(
    {
      current: ['', Validators.required],
      next: ['', [Validators.required, strongPassword]],
      confirm: ['', Validators.required],
    },
    { validators: passwordsMatch('next', 'confirm') },
  );

  protected invalid(form: 'info' | 'pw', name: string): boolean {
    const c = form === 'info' ? this.infoForm.get(name) : this.pwForm.get(name);
    return !!c && c.invalid && (c.dirty || c.touched);
  }

  protected saveInfo(): void {
    if (this.infoForm.invalid || this.infoBusy()) {
      this.infoForm.markAllAsTouched();
      return;
    }
    this.infoBusy.set(true);
    this.infoMessage.set(null);
    this.infoError.set(null);
    this.auth.updateProfile({ full_name: this.infoForm.getRawValue().fullName.trim() }).subscribe({
      next: () => {
        this.infoMessage.set('Vos informations ont été enregistrées.');
        this.infoBusy.set(false);
      },
      error: (e: HttpErrorResponse) => {
        this.infoError.set(apiErrorMessage(e));
        this.infoBusy.set(false);
      },
    });
  }

  protected savePassword(): void {
    if (this.pwForm.invalid || this.pwBusy()) {
      this.pwForm.markAllAsTouched();
      return;
    }
    const { current, next } = this.pwForm.getRawValue();
    this.pwBusy.set(true);
    this.pwMessage.set(null);
    this.pwError.set(null);
    this.auth.updateProfile({ current_password: current, new_password: next }).subscribe({
      next: () => {
        this.pwMessage.set('Votre mot de passe a été modifié.');
        this.pwForm.reset();
        this.pwBusy.set(false);
      },
      error: (e: HttpErrorResponse) => {
        this.pwError.set(apiErrorMessage(e));
        this.pwBusy.set(false);
      },
    });
  }
}
