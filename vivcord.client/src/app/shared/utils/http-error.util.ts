import { HttpErrorResponse } from '@angular/common/http';

export function extractHttpError(err: unknown, fallback: string): string {
  if (err instanceof HttpErrorResponse) {
    if (typeof err.error === 'string' && err.error.trim()) {
      return err.error;
    }
    if (err.error && typeof err.error === 'object') {
      const body = err.error as Record<string, unknown>;
      const detail = body['detail'];
      const title = body['title'];
      if (typeof detail === 'string' && detail.trim()) return detail;
      if (typeof title === 'string' && title.trim()) return title;
    }
  }
  return fallback;
}
