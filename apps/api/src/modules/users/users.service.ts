import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { Prisma, type UserRole } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { hashPassword } from '../../infrastructure/security/password.js';
import { isCheckViolation } from '../../shared/db.js';
import type { SafeUser } from '../auth/auth.types.js';
import { hasCostAccess } from '../auth/cost-access.js';
import { USERNAME_MESSAGE } from '../auth/password-policy.js';
import type { CreateUserDto, LoginEventQueryDto } from './dto/user.dto.js';

const SAFE_SELECT = {
  id: true, name: true, username: true, email: true, role: true, active: true,
  defaultInventoryLocationId: true, mustChangePassword: true, passwordChangedAt: true,
  costAccess: true, accessoryAccess: true, createdAt: true, updatedAt: true,
} as const;

// A limited administrator (ADMIN without costAccess) manages every account
// except the administrators' (docs/bitacora.md#administrador-limitado).
const ADMIN_ACCOUNTS_MESSAGE = 'Solo un administrador con acceso a costos gestiona las cuentas de administrador';

type Client = Prisma.TransactionClient | PrismaService;

// «Ventas y accesorios» is a seller with access to the accessories warehouse.
function accessoryAccessFor(role: UserRole, accessoryAccess: boolean | undefined) {
  if (accessoryAccess && role !== 'SALES') throw new BadRequestException('Solo un usuario de Ventas puede tener también Accesorios');
  return accessoryAccess === true;
}

// Which unique field a P2002 error was about (user name or e-mail).
function duplicateMessage(error: Prisma.PrismaClientKnownRequestError) {
  const target = JSON.stringify(error.meta ?? {});
  if (target.includes('email')) return 'Ya existe un usuario con ese correo';
  return 'Ya existe un usuario con ese nombre de usuario';
}

// A value the validation let through but a database rule refused (format of
// the user name, lowercase e-mail): a client error, never a 500.
function refusedByRule(error: unknown) {
  if (isCheckViolation(error)) return new BadRequestException(USERNAME_MESSAGE);
  return error;
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  // With the last successful login of each one (from the login log).
  async list() {
    const [users, last] = await Promise.all([
      this.prisma.user.findMany({ select: SAFE_SELECT, orderBy: { name: 'asc' } }),
      this.prisma.loginEvent.groupBy({ by: ['userId'], where: { type: 'LOGIN_OK', userId: { not: null } }, _max: { at: true } }),
    ]);
    const lastLogin = new Map(last.map((row) => [row.userId, row._max.at]));
    return users.map((user) => ({ ...user, lastLoginAt: lastLogin.get(user.id) ?? null }));
  }

  // The ID number is the initial password, never stored as such (only its
  // hash, like any password); the user must replace it at the first login.
  async create(dto: CreateUserDto, actor: SafeUser) {
    if (dto.role === 'ADMIN' && !hasCostAccess(actor)) throw new ForbiddenException(ADMIN_ACCOUNTS_MESSAGE);
    const accessoryAccess = accessoryAccessFor(dto.role ?? 'READ_ONLY', dto.accessoryAccess);
    const passwordHash = await hashPassword(dto.idNumber);
    try {
      return await this.prisma.user.create({
        data: {
          name: dto.name,
          username: dto.username,
          email: dto.email ?? null,
          passwordHash,
          mustChangePassword: true,
          passwordChangedAt: new Date(),
          role: dto.role ?? 'READ_ONLY',
          accessoryAccess,
        },
        select: SAFE_SELECT,
      });
    } catch (error: unknown) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(duplicateMessage(error));
      }
      throw refusedByRule(error);
    }
  }

  // Forgotten password: back to the ID number, to be changed at the next
  // login. Open sessions of that user end (passwordChangedAt). Logged with
  // the administrator who did it.
  async resetPassword(id: string, idNumber: string, actor: SafeUser) {
    const actorId = actor.id;
    if (id === actorId) {
      throw new BadRequestException('Para tu propia cuenta usa «Cambiar mi contraseña»');
    }
    const user = await this.manageable(this.prisma, id, actor);
    const passwordHash = await hashPassword(idNumber);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id },
        data: { passwordHash, mustChangePassword: true, passwordChangedAt: new Date() },
        select: SAFE_SELECT,
      });
      await tx.loginEvent.create({ data: { type: 'PASSWORD_RESET', identifier: user.username, userId: id, actorId } });
      return updated;
    });
  }

  async setUsername(id: string, username: string, actor: SafeUser) {
    await this.manageable(this.prisma, id, actor);
    try {
      return await this.prisma.user.update({ where: { id }, data: { username }, select: SAFE_SELECT });
    } catch (error: unknown) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('El usuario no existe');
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(duplicateMessage(error));
      }
      throw refusedByRule(error);
    }
  }

  // Logins, failed attempts and password changes, newest first.
  async loginEvents(query: LoginEventQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 50;
    const where: Prisma.LoginEventWhereInput = {
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.type ? { type: query.type } : {}),
    };
    const [total, items] = await this.prisma.$transaction([
      this.prisma.loginEvent.count({ where }),
      this.prisma.loginEvent.findMany({
        where,
        include: { user: { select: { id: true, name: true, username: true } }, actor: { select: { id: true, name: true } } },
        orderBy: [{ at: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items, page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  async setActive(id: string, active: boolean, actor: SafeUser) {
    if (!active && id === actor.id) {
      throw new BadRequestException('No puedes desactivar tu propia cuenta');
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.manageable(tx, id, actor);
        if (!active) {
          await this.assertAdminsRemain(tx, id, { admin: false, costAccess: false }, 'No se puede desactivar al último administrador activo');
        }
        return tx.user.update({ where: { id }, data: { active }, select: SAFE_SELECT });
      });
    } catch (error: unknown) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('El usuario no existe');
      }
      throw error;
    }
  }

  // Changes take effect on the user's next request: the guard re-reads the
  // role from the database every time.
  async setLocation(id: string, inventoryLocationId: string | null, actor: SafeUser) {
    await this.manageable(this.prisma, id, actor);
    if (inventoryLocationId) {
      const location = await this.prisma.inventoryLocation.findUnique({ where: { id: inventoryLocationId } });
      if (!location?.active) throw new BadRequestException('La ubicación no existe o está inactiva');
    }
    return this.prisma.user.update({ where: { id }, data: { defaultInventoryLocationId: inventoryLocationId }, select: SAFE_SELECT });
  }

  async setRole(id: string, role: UserRole, actor: SafeUser, accessoryAccess?: boolean) {
    if (id === actor.id) {
      throw new BadRequestException('No puedes cambiar tu propio rol');
    }
    if (role === 'ADMIN' && !hasCostAccess(actor)) throw new ForbiddenException(ADMIN_ACCOUNTS_MESSAGE);
    const withAccessories = accessoryAccessFor(role, accessoryAccess);
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.manageable(tx, id, actor);
        if (role !== 'ADMIN') {
          await this.assertAdminsRemain(tx, id, { admin: false, costAccess: false }, 'No se puede quitar el rol al último administrador activo');
        }
        // Access to costs belongs to administrators only (CHECK).
        return tx.user.update({
          where: { id },
          data: { role, accessoryAccess: withAccessories, ...(role === 'ADMIN' ? {} : { costAccess: false }) },
          select: SAFE_SELECT,
        });
      });
    } catch (error: unknown) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('El usuario no existe');
      }
      throw error;
    }
  }

  // Gives or removes access to costs to another administrator (the owner
  // only, see @CostAccess). Takes effect on that user's next request.
  async setCostAccess(id: string, costAccess: boolean, actor: SafeUser) {
    if (id === actor.id) throw new BadRequestException('No puedes cambiar tu propio acceso a costos');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const target = await this.manageable(tx, id, actor);
        if (target.role !== 'ADMIN') throw new BadRequestException('Solo un administrador puede tener acceso a costos');
        if (!costAccess) await this.assertAdminsRemain(tx, id, { admin: true, costAccess: false }, '');
        return tx.user.update({ where: { id }, data: { costAccess }, select: SAFE_SELECT });
      });
    } catch (error: unknown) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('El usuario no existe');
      }
      throw error;
    }
  }

  // The account exists and the actor may manage it: an administrator's
  // account only by an administrator with access to costs.
  private async manageable(client: Client, id: string, actor: SafeUser) {
    const target = await client.user.findUnique({ where: { id }, select: { id: true, username: true, role: true } });
    if (!target) throw new NotFoundException('El usuario no existe');
    if (target.role === 'ADMIN' && !hasCostAccess(actor)) throw new ForbiddenException(ADMIN_ACCOUNTS_MESSAGE);
    return target;
  }

  // Locks the active administrators, so concurrent changes can leave the
  // system neither without an active administrator nor without one with
  // access to costs. `after`: what the user `id` keeps after the change.
  private async assertAdminsRemain(tx: Prisma.TransactionClient, id: string, after: { admin: boolean; costAccess: boolean }, lastAdminMessage: string) {
    const admins = await tx.$queryRaw<{ id: string; costAccess: boolean }[]>`
      SELECT id, "costAccess" FROM "users" WHERE role = 'ADMIN' AND active = true FOR UPDATE`;
    if (!admins.some((admin) => admin.id === id)) return;
    const others = admins.filter((admin) => admin.id !== id);
    if (!after.admin && others.length === 0) throw new BadRequestException(lastAdminMessage);
    if (!after.costAccess && !others.some((admin) => admin.costAccess)) {
      throw new BadRequestException('Debe quedar al menos un administrador activo con acceso a costos');
    }
  }
}
