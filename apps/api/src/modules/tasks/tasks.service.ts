import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, Task } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { audit } from '../../shared/db.js';
import type { SafeUser } from '../auth/auth.types.js';
import { PushService } from '../push/push.service.js';
import {
  DEFAULT_PAGE_SIZE,
  type PaginationQueryDto,
} from '../inventory/dto/inventory-query.dto.js';
import type {
  CreateTaskDto,
  ListTasksQueryDto,
  ReopenTaskDto,
  TaskStatus,
  TaskSummaryQueryDto,
} from './dto/task.dto.js';

// Deadlines further away than this are almost certainly typos.
const MAX_DUE_DAYS = 366;

const personSelect = { select: { id: true, name: true, role: true } } as const;
const taskInclude = {
  assignee: personSelect,
  createdBy: personSelect,
  // Dispatch tasks: link only; requirements come from the dispatch itself.
  dispatch: { select: { id: true, number: true, status: true, salesOrder: { select: { number: true, customerName: true } }, _count: { select: { comments: true } } } },
  // Discount approval tasks: the request and its quote (no prices here).
  discountRequest: { select: { id: true, kind: true, status: true, requestedPercent: true, quote: { select: { id: true, number: true } } } },
  // Material request tasks (prepare / receive): link only.
  materialRequest: { select: { id: true, number: true, status: true } },
  // Billing tasks: the order to invoice (link only).
  salesOrder: { select: { id: true, number: true, customerName: true, invoiceNumber: true } },
  // Accessory notices: the voucher the administrator is told about.
  accessoryVoucher: { select: { id: true, number: true, kind: true } },
  // Sales return tasks (authorise / receive / credit note): link only.
  salesReturn: { select: { id: true, number: true, status: true } },
} satisfies Prisma.TaskInclude;

// Status is derived from the server clock: a task that was not completed
// before its deadline leaves the pending list and becomes "incomplete". It is
// never deleted, so it stays in the incomplete history.
//
// DISPATCH and DISCOUNT_APPROVAL tasks are different: they complete only
// through their own flow (confirming the dispatch / answering the discount
// request), stay "pending" (flagged overdue) after the deadline instead of
// becoming incomplete, and leave every list when cancelled.
export function taskStatus(task: Pick<Task, 'completedAt' | 'dueAt'> & Partial<Pick<Task, 'kind' | 'cancelledAt'>>, now: Date): TaskStatus {
  if (task.completedAt) return 'completed';
  if (task.kind && task.kind !== 'GENERAL') return 'pending';
  return task.dueAt.getTime() <= now.getTime() ? 'incomplete' : 'pending';
}

function statusWhere(status: TaskStatus, now: Date): Prisma.TaskWhereInput {
  switch (status) {
    case 'completed':
      return { completedAt: { not: null } };
    case 'incomplete':
      return { kind: 'GENERAL', completedAt: null, dueAt: { lte: now } };
    default:
      return {
        completedAt: null,
        cancelledAt: null,
        OR: [{ kind: { not: 'GENERAL' } }, { dueAt: { gt: now } }],
      };
  }
}

const STATUS_ORDER: Record<TaskStatus, Prisma.TaskOrderByWithRelationInput[]> = {
  pending: [{ dueAt: 'asc' }, { id: 'asc' }],
  completed: [{ completedAt: 'desc' }, { id: 'desc' }],
  incomplete: [{ dueAt: 'desc' }, { id: 'desc' }],
};

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly push: PushService,
  ) {}

  // Employees create tasks for themselves; ADMIN (the boss) can assign them
  // to any active user. The creator always comes from the session.
  async create(dto: CreateTaskDto, user: SafeUser) {
    const assigneeId = dto.assigneeId ?? user.id;
    if (assigneeId !== user.id && user.role !== 'ADMIN') {
      throw new ForbiddenException(
        'Solo un administrador puede asignar tareas a otras personas',
      );
    }

    const now = new Date();
    const dueAt = futureDue(dto.dueAt, now);

    if (assigneeId !== user.id) {
      const assignee = await this.prisma.user.findUnique({
        where: { id: assigneeId },
        select: { active: true },
      });
      if (!assignee) throw new NotFoundException('El usuario asignado no existe');
      if (!assignee.active) {
        throw new BadRequestException('El usuario asignado está inactivo');
      }
    }

    const task = await this.prisma.task.create({
      data: {
        title: dto.title,
        description: dto.description || null,
        dueAt,
        assigneeId,
        createdById: user.id,
        createdAt: now,
      },
      include: taskInclude,
    });
    // After the commit and without waiting: a push failure never changes or
    // repeats the task. Own tasks are not notified.
    if (assigneeId !== user.id) this.push.notifyTaskAssigned(assigneeId);
    return withStatus(task, now);
  }

  async list(query: ListTasksQueryDto, user: SafeUser) {
    const assigneeId = this.visibleAssignee(query.assigneeId, user);
    const status = query.status ?? 'pending';
    const { page, pageSize, skip } = paginate(query);
    const now = new Date();
    const where: Prisma.TaskWhereInput = {
      ...statusWhere(status, now),
      ...(assigneeId ? { assigneeId } : {}),
    };

    const [total, items] = await this.prisma.$transaction([
      this.prisma.task.count({ where }),
      this.prisma.task.findMany({
        where,
        include: taskInclude,
        orderBy: STATUS_ORDER[status],
        skip,
        take: pageSize,
      }),
    ]);

    return {
      items: items.map((task) => withStatus(task, now)),
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      serverTime: now.toISOString(),
    };
  }

  async summary(query: TaskSummaryQueryDto, user: SafeUser) {
    const assigneeId = this.visibleAssignee(query.assigneeId, user);
    const now = new Date();
    const scope = assigneeId ? { assigneeId } : {};
    const endOfDay = new Date(now.getTime() + 24 * 3_600_000);
    const [pending, dueSoon, completed, incomplete] = await this.prisma.$transaction([
      this.prisma.task.count({ where: { ...scope, ...statusWhere('pending', now) } }),
      this.prisma.task.count({
        where: { ...scope, completedAt: null, cancelledAt: null, dueAt: { gt: now, lte: endOfDay } },
      }),
      this.prisma.task.count({ where: { ...scope, ...statusWhere('completed', now) } }),
      this.prisma.task.count({ where: { ...scope, ...statusWhere('incomplete', now) } }),
    ]);
    return { pending, dueSoon, completed, incomplete, serverTime: now.toISOString() };
  }

  async get(id: string, user: SafeUser) {
    const task = await this.prisma.task.findUnique({ where: { id }, include: taskInclude });
    if (!task || !this.canSee(task, user)) {
      // Same answer for "does not exist" and "not yours".
      throw new NotFoundException('La tarea no existe');
    }
    return withStatus(task, new Date());
  }

  // Only the assignee completes a task, and only before its deadline. The
  // conditional update is atomic: two clicks or a click racing the deadline
  // cannot complete an expired task (also guarded by a CHECK constraint).
  async complete(id: string, user: SafeUser) {
    const now = new Date();
    const updated = await this.prisma.task.updateMany({
      where: { id, kind: 'GENERAL', assigneeId: user.id, completedAt: null, dueAt: { gt: now } },
      data: { completedAt: now },
    });

    let task = await this.prisma.task.findUnique({ where: { id }, include: taskInclude });
    if (!task || !this.canSee(task, user)) {
      throw new NotFoundException('La tarea no existe');
    }
    if (updated.count === 1) return withStatus(task, now);
    // An accessory notice has nothing to authorise: its assignee marks it as
    // seen at any time, even after its date (like other flow tasks, it stays
    // pending instead of becoming incomplete).
    // A pending sale price closes by itself when every line has its price;
    // its assignee may also close it to keep the current prices.
    // A line taken out of a material request (INCOMPLETE_BUNDLE) is marked
    // reviewed at any time (docs/bitacora.md#solicitud-de-materiales).
    if (
      (task.kind === 'ACCESSORY_NOTICE' || task.kind === 'SALE_PRICE_PENDING' || task.kind === 'INCOMPLETE_BUNDLE') &&
      task.assigneeId === user.id &&
      !task.completedAt &&
      !task.cancelledAt
    ) {
      await this.prisma.task.updateMany({ where: { id, completedAt: null }, data: { completedAt: now } });
      task = await this.prisma.task.findUniqueOrThrow({ where: { id }, include: taskInclude });
      return withStatus(task, now);
    }
    if (task.kind === 'DISPATCH') {
      throw new ConflictException(
        'Las tareas de despacho se completan al confirmar la salida del despacho, no desde aquí',
      );
    }
    if (task.kind === 'MATERIAL_REQUEST' || task.kind === 'MATERIAL_RECEPTION') {
      throw new ConflictException(
        task.kind === 'MATERIAL_REQUEST'
          ? 'Las solicitudes de materiales se completan al confirmar su salida desde la solicitud'
          : 'La recepción se completa al marcar la solicitud como recibida',
      );
    }
    if (task.kind === 'DISCOUNT_APPROVAL') {
      throw new ConflictException(
        'Las solicitudes de descuento se completan al aprobarlas o rechazarlas desde la cotización',
      );
    }
    if (task.kind === 'UNTRACKED_DELIVERY') {
      throw new ConflictException('La entrega de una venta sin inventario se completa con «Marcar entregado» en la tarea');
    }
    if (task.kind === 'BILLING') {
      throw new ConflictException('La tarea de facturación se completa al registrar el número de factura en la orden');
    }
    if (task.kind === 'RETURN_APPROVAL' || task.kind === 'RETURN_RECEPTION' || task.kind === 'CREDIT_NOTE') {
      throw new ConflictException(
        task.kind === 'RETURN_APPROVAL'
          ? 'La tarea se completa al autorizar o rechazar la devolución'
          : task.kind === 'RETURN_RECEPTION'
            ? 'La tarea se completa al registrar lo recibido en la devolución'
            : 'La tarea se completa al registrar el número de la nota crédito en la devolución',
      );
    }
    if (task.assigneeId !== user.id) {
      throw new ForbiddenException('Solo la persona asignada puede completar la tarea');
    }
    // Retried or double click: already completed, nothing changes.
    if (task.completedAt) return withStatus(task, now);
    throw new ConflictException(
      'La tarea venció sin completarse y quedó en la lista de incompletas',
    );
  }

  // «Reanudar» (user, 23/12/2026): the administrator gives a common task that
  // expired without being done a new deadline. A completed one stays closed,
  // and the tasks of a flow never expire.
  async reopen(id: string, dto: ReopenTaskDto, user: SafeUser) {
    const now = new Date();
    const dueAt = futureDue(dto.dueAt, now);
    const task = await this.prisma.$transaction(async (tx) => {
      const before = await tx.task.findUnique({ where: { id }, include: { assignee: { select: { name: true, active: true } } } });
      if (!before) throw new NotFoundException('La tarea no existe');
      if (before.kind !== 'GENERAL') throw new ConflictException('Esa tarea se cierra desde su propio proceso: no se reanuda');
      if (before.completedAt) throw new ConflictException('La tarea ya está completada: no se reanuda');
      if (!before.assignee.active) throw new ConflictException(`${before.assignee.name} está inactivo: crea la tarea de nuevo para otra persona`);
      const { count } = await tx.task.updateMany({ where: { id, completedAt: null, dueAt: { lte: now } }, data: { dueAt } });
      if (count === 0) throw new ConflictException('La tarea sigue pendiente: no ha vencido');
      await audit(tx, { entity: 'Task', entityId: id, action: 'REOPENED', userId: user.id, data: { previousDueAt: before.dueAt.toISOString(), dueAt: dueAt.toISOString() } });
      return tx.task.findUniqueOrThrow({ where: { id }, include: taskInclude });
    });
    if (task.assigneeId !== user.id) this.push.notifyTaskAssigned(task.assigneeId);
    return withStatus(task, now);
  }

  private canSee(task: Pick<Task, 'assigneeId' | 'createdById'>, user: SafeUser) {
    return user.role === 'ADMIN' || task.assigneeId === user.id || task.createdById === user.id;
  }

  // ADMIN sees everyone (or one employee); other roles only their own tasks.
  private visibleAssignee(requested: string | undefined, user: SafeUser) {
    if (user.role === 'ADMIN') return requested;
    if (requested && requested !== user.id) {
      throw new ForbiddenException('Solo puedes consultar tus propias tareas');
    }
    return user.id;
  }
}

function futureDue(value: string, now: Date) {
  const dueAt = new Date(value);
  if (Number.isNaN(dueAt.getTime())) throw new BadRequestException('dueAt no es una fecha válida');
  if (dueAt.getTime() <= now.getTime() + 60_000) throw new BadRequestException('El vencimiento debe ser al menos un minuto en el futuro');
  if (dueAt.getTime() > now.getTime() + MAX_DUE_DAYS * 86_400_000) throw new BadRequestException(`El vencimiento no puede superar ${MAX_DUE_DAYS} días`);
  return dueAt;
}

function withStatus<T extends Pick<Task, 'completedAt' | 'dueAt'> & Partial<Pick<Task, 'kind' | 'cancelledAt'>>>(task: T, now: Date) {
  return {
    ...task,
    status: taskStatus(task, now),
    overdue: task.kind !== undefined && task.kind !== 'GENERAL' && !task.completedAt && task.dueAt.getTime() <= now.getTime(),
  };
}

function paginate(query: PaginationQueryDto) {
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
  return { page, pageSize, skip: (page - 1) * pageSize };
}
