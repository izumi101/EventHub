import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Observable, catchError, map, of, switchMap, throwError } from 'rxjs';
import { apiErrorBody } from '../api/api-error';
import { MfaMethod } from '../services/mfa.service';
import { StepUpService } from '../services/step-up.service';
import { isOwnApi } from './auth.interceptor';

export const STEP_UP_REQUIRED = 'mfa_step_up_required';

/** True for the 403 the API sends when a sensitive action needs a fresh second factor. */
export function isStepUpRequired(err: unknown): boolean {
  return (
    err instanceof HttpErrorResponse &&
    err.status === 403 &&
    apiErrorBody(err)?.['code'] === STEP_UP_REQUIRED
  );
}

function methodsOf(err: HttpErrorResponse): MfaMethod[] {
  const methods = apiErrorBody(err)?.['methods'];
  return Array.isArray(methods) ? (methods as MfaMethod[]) : [];
}

/** The text of a Blob, via FileReader (also available where Blob.text() is not). */
function readText(blob: Blob): Observable<string> {
  return new Observable<string>((subscriber) => {
    const reader = new FileReader();
    reader.onload = () => {
      subscriber.next(typeof reader.result === 'string' ? reader.result : '');
      subscriber.complete();
    };
    reader.onerror = () => subscriber.error(reader.error);
    reader.readAsText(blob);
    return () => {
      if (reader.readyState === FileReader.LOADING) reader.abort();
    };
  });
}

/**
 * File downloads (`responseType: 'blob'`) get their error body as a Blob too,
 * so the JSON `code` of a 403 would be unreadable. A JSON Blob is parsed and
 * the same error is returned with the parsed body; anything else is returned
 * as it is.
 */
export function withJsonErrorBody(err: unknown): Observable<unknown> {
  if (
    !(err instanceof HttpErrorResponse) ||
    !(err.error instanceof Blob) ||
    !err.error.type.includes('json')
  ) {
    return of(err);
  }
  return readText(err.error).pipe(
    map(
      (text) =>
        new HttpErrorResponse({
          error: JSON.parse(text) as unknown,
          headers: err.headers,
          status: err.status,
          url: err.url ?? undefined,
        }),
    ),
    catchError(() => of(err)),
  );
}

/**
 * Sensitive endpoints answer 403 `mfa_step_up_required` when the session's
 * last second-factor proof is too old. This opens the step-up dialog and, once
 * the user verified a factor (the dialog stores the new access token), sends
 * the original request again — once. If the user cancels, the caller gets the
 * original 403.
 *
 * Registered before authInterceptor, so the retry passes through it and
 * carries the new token.
 */
export const stepUpInterceptor: HttpInterceptorFn = (req, next) => {
  if (!isOwnApi(req.url) || req.url.includes('/auth/mfa/step-up/')) return next(req);
  const stepUp = inject(StepUpService);

  return next(req).pipe(
    catchError((raw: unknown) =>
      withJsonErrorBody(raw).pipe(
        switchMap((err) => {
          if (!isStepUpRequired(err)) return throwError(() => err);
          return stepUp
            .confirm(methodsOf(err as HttpErrorResponse))
            .pipe(switchMap((verified) => (verified ? next(req) : throwError(() => err))));
        }),
      ),
    ),
  );
};
