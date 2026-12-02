import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';
import type { SafeUser } from '../auth/auth.types.js';
import { UsersService } from './users.service.js';

// Unit test: the real database always has the local administrator, so the
// "last active admin" rule is checked with a fake transaction client. Ids that
// start with "admin" are administrators; `limited` ones have no access to costs.
const person = (id: string, costAccess = true): SafeUser => ({
  id, name: id, username: id, email: null, role: 'ADMIN', active: true,
  defaultInventoryLocationId: null, mustChangePassword: false, costAccess, accessoryAccess: false,
});
const owner = (id: string) => person(id);
const limited = (id: string) => person(id, false);

const build = (activeAdmins: string[], withoutCosts: string[] = []) => {
  const update = vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({ id: where.id, ...data }));
  const tx = {
    $queryRaw: vi.fn(async () => activeAdmins.map((id) => ({ id, costAccess: !withoutCosts.includes(id) }))),
    user: {
      update,
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        username: where.id,
        role: where.id.startsWith('admin') ? 'ADMIN' : 'SALES',
      })),
    },
  };
  const prisma = {
    ...tx,
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  } as unknown as PrismaService;
  return { service: new UsersService(prisma), tx, update };
};

describe('UsersService.setActive', () => {
  it('refuses to deactivate the last active administrator', async () => {
    const { service, update } = build(['admin-1']);
    await expect(service.setActive('admin-1', false, owner('admin-2'))).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });

  it('allows deactivating an admin when another active admin remains', async () => {
    const { service, update } = build(['admin-1', 'admin-2']);
    await expect(service.setActive('admin-1', false, owner('admin-2'))).resolves.toMatchObject({ active: false });
    expect(update).toHaveBeenCalledOnce();
  });

  it('refuses to deactivate the last administrator with access to costs', async () => {
    const { service, update } = build(['admin-1', 'admin-2'], ['admin-2']);
    await expect(service.setActive('admin-1', false, owner('admin-2'))).rejects.toThrow('acceso a costos');
    expect(update).not.toHaveBeenCalled();
  });

  it('allows deactivating non-admin users and reactivating anyone', async () => {
    const { service, tx } = build(['admin-1']);
    await expect(service.setActive('warehouse-1', false, owner('admin-1'))).resolves.toMatchObject({ active: false });
    await expect(service.setActive('admin-9', true, owner('admin-1'))).resolves.toMatchObject({ active: true });
    // Reactivation does not need to lock the admins.
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
  });

  it('still refuses self-deactivation', async () => {
    const { service } = build(['admin-1', 'admin-2']);
    await expect(service.setActive('admin-1', false, owner('admin-1'))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a limited administrator manages other users but not administrators', async () => {
    const { service, update } = build(['admin-1', 'admin-2'], ['admin-2']);
    await expect(service.setActive('warehouse-1', false, limited('admin-2'))).resolves.toMatchObject({ active: false });
    await expect(service.setActive('admin-1', false, limited('admin-2'))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.setActive('admin-3', true, limited('admin-2'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(update).toHaveBeenCalledOnce();
  });
});

describe('UsersService.setRole', () => {
  it('refuses to demote the last active administrator', async () => {
    const { service, update } = build(['admin-1']);
    await expect(service.setRole('admin-1', 'WAREHOUSE', owner('admin-2'))).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });

  it('demotes an admin when another active admin remains, and promotes freely', async () => {
    const { service, tx, update } = build(['admin-1', 'admin-2']);
    await expect(service.setRole('admin-1', 'SALES', owner('admin-2'))).resolves.toMatchObject({ role: 'SALES', costAccess: false });
    await expect(service.setRole('user-9', 'ADMIN', owner('admin-2'))).resolves.toMatchObject({ role: 'ADMIN' });
    // A promoted administrator starts without access to costs.
    expect(update.mock.calls[1][0].data).not.toHaveProperty('costAccess');
    // Promotion does not need to lock the admins.
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
  });

  it('refuses changing your own role', async () => {
    const { service } = build(['admin-1', 'admin-2']);
    await expect(service.setRole('admin-1', 'READ_ONLY', owner('admin-1'))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a limited administrator neither promotes to ADMIN nor changes an administrator', async () => {
    const { service, update } = build(['admin-1', 'admin-2'], ['admin-2']);
    await expect(service.setRole('user-9', 'ADMIN', limited('admin-2'))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.setRole('admin-1', 'SALES', limited('admin-2'))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.setRole('user-9', 'WAREHOUSE', limited('admin-2'))).resolves.toMatchObject({ role: 'WAREHOUSE' });
    expect(update).toHaveBeenCalledOnce();
  });
});

describe('UsersService.setCostAccess', () => {
  it('gives and removes access to costs of another administrator', async () => {
    const { service } = build(['admin-1', 'admin-2'], ['admin-2']);
    await expect(service.setCostAccess('admin-2', true, owner('admin-1'))).resolves.toMatchObject({ costAccess: true });
    await expect(service.setCostAccess('admin-2', false, owner('admin-1'))).resolves.toMatchObject({ costAccess: false });
  });

  it('refuses yourself, non-administrators and leaving nobody with access', async () => {
    const { service, update } = build(['admin-1', 'admin-2'], ['admin-1']);
    await expect(service.setCostAccess('admin-1', true, owner('admin-1'))).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.setCostAccess('user-9', true, owner('admin-1'))).rejects.toThrow('Solo un administrador');
    // admin-2 is the only one with access (admin-1 lost it meanwhile).
    await expect(service.setCostAccess('admin-2', false, owner('admin-1'))).rejects.toThrow('acceso a costos');
    expect(update).not.toHaveBeenCalled();
  });
});

describe('UsersService.create', () => {
  it('only an administrator with access to costs creates administrators', async () => {
    const { service } = build(['admin-1']);
    const dto = { name: 'Nuevo', username: 'nuevo', idNumber: '12345678', role: 'ADMIN' as const };
    await expect(service.create(dto, limited('admin-2'))).rejects.toBeInstanceOf(ForbiddenException);
  });
});
