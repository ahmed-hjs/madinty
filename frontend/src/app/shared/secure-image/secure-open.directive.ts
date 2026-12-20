import { HttpClient } from '@angular/common/http';
import { Directive, HostListener, inject, input } from '@angular/core';
import { API_ORIGIN } from '../../core/config/api.config';

// Ouvre un fichier protégé (pièce justificative PDF) : il est téléchargé avec le jeton JWT, puis affiché.
@Directive({ selector: 'button[appSecureOpen]', standalone: true })
export class SecureOpenDirective {
  readonly appSecureOpen = input.required<string>();
  private readonly http = inject(HttpClient);

  @HostListener('click')
  open(): void {
    const path = this.appSecureOpen();
    const url = path.startsWith('http') ? path : `${API_ORIGIN}${path}`;
    const tab = window.open('', '_blank');
    this.http.get(url, { responseType: 'blob' }).subscribe({
      next: (blob) => {
        const objectUrl = URL.createObjectURL(blob);
        if (tab) tab.location.href = objectUrl;
        else window.location.assign(objectUrl);
        setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
      },
      error: () => tab?.close(),
    });
  }
}
