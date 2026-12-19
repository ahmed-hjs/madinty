import { AfterViewInit, Directive, ElementRef, OnDestroy, inject, output } from '@angular/core';

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Dialogues ouverts, du plus ancien au plus récent : seul le dernier réagit au clavier. */
const stack: DialogDirective[] = [];

/**
 * Comportement commun des fenêtres et panneaux modaux (même logique que la fenêtre de connexion) :
 * focus initial dans la fenêtre, focus piégé (Tab / Maj+Tab), Échap pour fermer,
 * retour du focus à l'élément d'origine et blocage du défilement de la page.
 * Usage : <section role="dialog" aria-modal="true" appDialog (dismiss)="close()">.
 */
@Directive({
  selector: '[appDialog]',
  standalone: true,
  host: { tabindex: '-1', '(document:keydown)': 'onKeydown($event)' },
})
export class DialogDirective implements AfterViewInit, OnDestroy {
  readonly dismiss = output<void>();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly opener = document.activeElement as HTMLElement | null;

  constructor() {
    stack.push(this);
    document.body.style.overflow = 'hidden';
  }

  ngAfterViewInit(): void {
    setTimeout(() => {
      const root = this.host.nativeElement;
      const target =
        root.querySelector<HTMLElement>('[data-autofocus]') ??
        root.querySelector<HTMLElement>('input:not([disabled]):not([type="checkbox"]):not([type="radio"]),select:not([disabled]),textarea:not([disabled])');
      (target ?? root).focus();
    });
  }

  ngOnDestroy(): void {
    const i = stack.indexOf(this);
    if (i >= 0) stack.splice(i, 1);
    if (!stack.length) document.body.style.overflow = '';
    if (this.opener?.isConnected) this.opener.focus();
  }

  onKeydown(event: KeyboardEvent): void {
    if (stack[stack.length - 1] !== this) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.dismiss.emit();
      return;
    }
    if (event.key !== 'Tab') return;
    const root = this.host.nativeElement;
    const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
    if (!items.length) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !root.contains(active))) {
      last.focus();
      event.preventDefault();
    } else if (!event.shiftKey && (active === last || !root.contains(active))) {
      first.focus();
      event.preventDefault();
    }
  }
}
