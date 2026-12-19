import { HttpClient } from '@angular/common/http';
import { Directive, ElementRef, effect, inject, input } from '@angular/core';
import { API_ORIGIN } from '../../core/config/api.config';

/**
 * Affiche une image réservée (photo masquée par la modération) : une balise <img src> n'envoie pas
 * le jeton, on charge donc l'image via HttpClient (intercepteur JWT) puis on l'affiche en URL locale.
 * Usage : <img [appSecureSrc]="image.url" alt="…">.
 */
@Directive({ selector: 'img[appSecureSrc]', standalone: true })
export class SecureSrcDirective {
  readonly appSecureSrc = input.required<string>();
  private readonly http = inject(HttpClient);
  private readonly img = inject<ElementRef<HTMLImageElement>>(ElementRef);

  constructor() {
    effect((onCleanup) => {
      const path = this.appSecureSrc();
      const url = path.startsWith('http') ? path : `${API_ORIGIN}${path}`;
      let objectUrl: string | null = null;
      const sub = this.http.get(url, { responseType: 'blob' }).subscribe({
        next: (blob) => {
          objectUrl = URL.createObjectURL(blob);
          this.img.nativeElement.src = objectUrl;
        },
        error: () => this.img.nativeElement.removeAttribute('src'),
      });
      onCleanup(() => {
        sub.unsubscribe();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      });
    });
  }
}
