import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from '@nestjs/common';
import { map, type Observable } from 'rxjs';
import type { AuthenticatedRequest, SafeUser } from './auth.types.js';

// Origin and supplier of the material: only the administrator sees them
// (docs/bitacora.md, «Reglas vigentes»). The screens already hid them; this
// keeps them out of what the API answers.
const KEYS: ReadonlySet<string> = new Set(['origin', 'supplier', 'supplierId', 'supplierName', 'originCode']);

export const seesProvenance = (user: Pick<SafeUser, 'role'> | undefined) => user?.role === 'ADMIN';

// A copy with those fields in null, at any depth. What a chip says
// (`decoded`) stays for the warehouse: it registers the bundle with it.
export function hideProvenance<T>(value: T, user: Pick<SafeUser, 'role'> | undefined, keys = KEYS): T {
  if (seesProvenance(user)) return value;
  const walk = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(walk);
    if (item === null || typeof item !== 'object') return item;
    const prototype: unknown = Object.getPrototypeOf(item);
    // Dates, amounts and files are left as they are.
    if (prototype !== Object.prototype && prototype !== null) return item;
    return Object.fromEntries(
      Object.entries(item).map(([key, inner]) => {
        if (keys.has(key)) return [key, null];
        return [key, key === 'decoded' && user?.role === 'WAREHOUSE' ? inner : walk(inner)];
      }),
    );
  };
  return walk(value) as T;
}

// For the controllers whose answers carry stock.
@Injectable()
export class HideProvenanceInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const { user } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    return next.handle().pipe(map((body: unknown) => hideProvenance(body, user)));
  }
}
