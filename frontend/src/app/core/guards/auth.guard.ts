import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthModalService } from '../../features/auth/auth-modal.service';
import { AuthService } from '../services/auth.service';

export const authGuard: CanActivateFn = (_route, state) => {
  const router = inject(Router);
  if (inject(AuthService).user()) return true;
  inject(AuthModalService).open('login', {
    reason: 'Connectez-vous pour accéder à cet espace.',
    onSuccess: () => void router.navigateByUrl(state.url),
  });
  return router.createUrlTree(['/']);
};
