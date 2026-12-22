import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '../../generated/prisma/client.js';
import { COST_ACCESS_KEY, PUBLIC_KEY, ROLES_KEY } from './auth.metadata.js';
import type { AuthenticatedRequest } from './auth.types.js';
import { operatesAccessories } from './accessory-access.js';
import { COST_ACCESS_MESSAGE, hasCostAccess } from './cost-access.js';

// Roles that only reach routes naming them explicitly, not even for reading:
// China (retired on 22/12/2026: no route names it any more), billing (its tasks and the
// orders sent to billing) and accessories (its own screens, built in stages;
// never profiles, costs nor users).
const RESTRICTED_ROLES: readonly UserRole[] = ['CHINA_OPERATOR', 'BILLING', 'ACCESSORIES'];

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.user) throw new UnauthorizedException('Debes iniciar sesión');
    const allowed = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, targets);
    // Costs and margins: the owner only, whatever the roles of the route.
    if (this.reflector.getAllAndOverride<boolean>(COST_ACCESS_KEY, targets) && !hasCostAccess(request.user)) {
      throw new ForbiddenException(COST_ACCESS_MESSAGE);
    }
    if (allowed) {
      if (allowed.includes(request.user.role)) return true;
      // «Ventas y accesorios»: a seller who also reaches the accessories routes.
      if (allowed.includes('ACCESSORIES') && operatesAccessories(request.user)) return true;
    } else if (RESTRICTED_ROLES.includes(request.user.role)) {
      throw new ForbiddenException('No tienes permisos para esta operación');
    } else {
      // Existing catalog/location reads: authenticated users.
      // Existing writes: administrators, until explicit business roles are added.
      if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return true;
      if (request.user.role === 'ADMIN') return true;
    }
    throw new ForbiddenException('No tienes permisos para esta operación');
  }
}
