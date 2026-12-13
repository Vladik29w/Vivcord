import { Injectable, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

const LAST_CHAT_STORAGE_KEY = 'lastChat';

@Injectable({
  providedIn: 'root',
})
export class LastChatStorageService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  public get(): string | null {
    if (!this.isBrowser) return null;
    try {
      return localStorage.getItem(LAST_CHAT_STORAGE_KEY);
    } catch {
      return null;
    }
  }

  public set(username: string): void {
    if (!this.isBrowser) return;
    try {
      localStorage.setItem(LAST_CHAT_STORAGE_KEY, username);
    } catch {
      // Storage unavailable (private mode, quota, etc.)
    }
  }

  public clear(): void {
    if (!this.isBrowser) return;
    try {
      localStorage.removeItem(LAST_CHAT_STORAGE_KEY);
    } catch {
      // Storage unavailable
    }
  }
}
