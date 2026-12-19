import { Routes } from '@angular/router';
import { HomeComponent } from './features/home/home.component';
import { authGuard } from './core/guards/auth.guard';
import { roleGuard } from './core/guards/role.guard';

export const routes: Routes = [
  { path: '', component: HomeComponent, title: 'MADINTY — Signalez. Suivez. Améliorez votre ville.' },
  {
    path: 'organismes',
    title: 'Organismes partenaires — MADINTY',
    loadComponent: () => import('./features/organismes/organismes.component').then((m) => m.OrganismesComponent),
  },
  {
    path: 'organismes/:slug',
    title: 'Organisme partenaire — MADINTY',
    loadComponent: () =>
      import('./features/organismes/organisme-detail.component').then((m) => m.OrganismeDetailComponent),
  },
  {
    path: 'comment-ca-marche',
    title: 'Comment ça marche — MADINTY',
    loadComponent: () => import('./features/info/how-it-works.component').then((m) => m.HowItWorksComponent),
  },
  {
    path: 'contact',
    title: 'Contact — MADINTY',
    loadComponent: () => import('./features/info/contact.component').then((m) => m.ContactComponent),
  },
  {
    path: 'signalements/:ref',
    title: 'Signalement — MADINTY',
    loadComponent: () =>
      import('./features/signalement/signalement-detail.component').then((m) => m.SignalementDetailComponent),
  },
  {
    path: 'citoyen',
    pathMatch: 'full',
    title: 'Mon tableau de bord — MADINTY',
    canActivate: [roleGuard('citizen')],
    loadComponent: () =>
      import('./features/citoyen/tableau-de-bord.component').then((m) => m.TableauDeBordComponent),
  },
  {
    path: 'citoyen/nouveau',
    title: 'Nouveau signalement — MADINTY',
    canActivate: [roleGuard('citizen')],
    loadComponent: () =>
      import('./features/citoyen/nouveau-signalement.component').then((m) => m.NouveauSignalementComponent),
  },
  {
    path: 'citoyen/mes-signalements',
    title: 'Mes signalements — MADINTY',
    canActivate: [roleGuard('citizen')],
    loadComponent: () =>
      import('./features/citoyen/mes-signalements.component').then((m) => m.MesSignalementsComponent),
  },
  {
    path: 'organisme',
    pathMatch: 'full',
    title: 'Espace organisme — MADINTY',
    canActivate: [roleGuard('organization')],
    loadComponent: () =>
      import('./features/organisme/organisme.component').then((m) => m.OrganismeComponent),
  },
  {
    path: 'organisme/equipes',
    title: 'Équipes — MADINTY',
    canActivate: [roleGuard('organization')],
    loadComponent: () => import('./features/organisme/equipes.component').then((m) => m.EquipesComponent),
  },
  {
    path: 'organisme/indicateurs',
    title: 'Indicateurs — MADINTY',
    canActivate: [roleGuard('organization')],
    loadComponent: () => import('./features/organisme/indicateurs.component').then((m) => m.IndicateursComponent),
  },
  {
    path: 'terrain',
    title: 'Espace terrain — MADINTY',
    canActivate: [roleGuard('team_lead')],
    loadComponent: () =>
      import('./features/terrain/terrain.component').then((m) => m.TerrainComponent),
  },
  {
    path: 'admin',
    title: 'Administration — MADINTY',
    canActivate: [roleGuard('admin')],
    loadComponent: () =>
      import('./features/admin/admin.component').then((m) => m.AdminComponent),
  },
  {
    path: 'notifications',
    title: 'Notifications — MADINTY',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/compte/notifications.component').then((m) => m.NotificationsComponent),
  },
  {
    path: 'profil',
    title: 'Mon profil — MADINTY',
    canActivate: [authGuard],
    loadComponent: () => import('./features/compte/profil.component').then((m) => m.ProfilComponent),
  },
  { path: '**', redirectTo: '' },
];
