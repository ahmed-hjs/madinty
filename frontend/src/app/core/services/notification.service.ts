import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, tap } from 'rxjs';
import { API_URL } from '../config/api.config';

export interface AppNotification {
  id: number;
  report_id: number | null;
  report_reference: string | null;
  type: string;
  content: string;
  is_read: boolean;
  created_at: string;
}

interface NotificationList {
  unread: number;
  items: AppNotification[];
}

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_URL}/notifications`;

  readonly unread = signal(0);

  list(): Observable<NotificationList> {
    return this.http.get<NotificationList>(this.base).pipe(tap((res) => this.unread.set(res.unread)));
  }

  refreshUnread(): void {
    this.list().subscribe({ error: () => this.unread.set(0) });
  }

  markRead(id: number): Observable<unknown> {
    return this.http
      .post(`${this.base}/${id}/read`, {})
      .pipe(tap(() => this.unread.update((n) => Math.max(0, n - 1))));
  }

  markAllRead(): Observable<unknown> {
    return this.http.post(`${this.base}/read-all`, {}).pipe(tap(() => this.unread.set(0)));
  }
}
