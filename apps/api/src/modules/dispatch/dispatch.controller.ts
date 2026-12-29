import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Roles } from '../auth/auth.metadata.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import { ReasonDto } from '../sales/dto/sales.dto.js';
import { DispatchService } from './dispatch.service.js';
import {
  ConfirmDispatchDto,
  CreateDispatchDto,
  DispatchCommentDto,
  DispatchQueryDto,
  MissingLooseDto,
  PrepareLooseDto,
  ReassignDispatchDto,
  ResolveIncidentDto,
  ScanDto,
  SetPickDto,
  SetPiecesDto,
  SetUntrackedLooseDto,
} from './dto/dispatch.dto.js';

function sessionUser(request: AuthenticatedRequest) {
  if (!request.user) throw new UnauthorizedException();
  return request.user;
}

// SALES generates dispatches of its own orders (without general task
// permissions); WAREHOUSE executes those of its location; ADMIN everything.
// Object-level checks (owner, assignee, location) live in the service.
@Controller()
export class DispatchController {
  constructor(private readonly dispatches: DispatchService) {}

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Get('dispatches/eligible-assignees')
  eligibleAssignees(@Query('inventoryLocationId') inventoryLocationId?: string, @Query('branchId') branchId?: string) {
    return this.dispatches.eligibleAssigneesFor({ inventoryLocationId: inventoryLocationId ? String(inventoryLocationId) : undefined, branchId: branchId ? String(branchId) : undefined });
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Post('sales-orders/:id/dispatches')
  create(@Param('id') orderId: string, @Body() dto: CreateDispatchDto, @Req() request: AuthenticatedRequest) {
    return this.dispatches.create(orderId, dto, sessionUser(request));
  }

  @Roles('ADMIN', 'SALES', 'WAREHOUSE', 'ACCESSORIES')
  @Get('dispatches')
  list(@Query() query: DispatchQueryDto, @Req() request: AuthenticatedRequest) {
    return this.dispatches.list(query, sessionUser(request));
  }

  // Loose profiles without inventory delivered (audit; docs/bitacora.md#sueltos-sin-inventariar).
  // Before 'dispatches/:id', so it is not taken as an id.
  @Roles('ADMIN')
  @Get('dispatches/untracked-loose')
  untrackedLoose(@Query('from') from?: string, @Query('to') to?: string) {
    return this.dispatches.untrackedLooseReport({ from: from ? String(from) : undefined, to: to ? String(to) : undefined });
  }

  @Roles('ADMIN', 'SALES', 'WAREHOUSE', 'ACCESSORIES')
  @Get('dispatches/:id')
  get(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.dispatches.get(id, sessionUser(request));
  }

  // Handheld read (gun in BLE or keyboard mode). Prepares a matching bundle.
  @Roles('ADMIN', 'WAREHOUSE', 'ACCESSORIES')
  @Throttle({ default: { limit: 600, ttl: 60000 } })
  @Post('dispatches/:id/scan')
  @HttpCode(HttpStatus.OK)
  scan(@Param('id') id: string, @Body() dto: ScanDto, @Req() request: AuthenticatedRequest) {
    const user = sessionUser(request);
    return this.dispatches.scan(id, dto.epc, user, { source: 'HANDHELD', userId: user.id, prepare: true });
  }

  @Roles('ADMIN', 'WAREHOUSE', 'ACCESSORIES')
  @Patch('dispatches/:id/picks/:bundleId')
  setPick(@Param('id') id: string, @Param('bundleId') bundleId: string, @Body() dto: SetPickDto, @Req() request: AuthenticatedRequest) {
    return this.dispatches.setPick(id, bundleId, dto.quantity, sessionUser(request), dto.dispatchLineId);
  }

  @Roles('ADMIN', 'WAREHOUSE')
  @Post('dispatches/:id/lines/:lineId/pieces')
  @HttpCode(HttpStatus.OK)
  setPieces(@Param('id') id: string, @Param('lineId') lineId: string, @Body() dto: SetPiecesDto, @Req() request: AuthenticatedRequest) {
    return this.dispatches.setPieces(id, lineId, dto.offcut, sessionUser(request));
  }

  @Roles('ADMIN', 'WAREHOUSE')
  @Post('dispatches/:id/lines/:lineId/untracked')
  @HttpCode(HttpStatus.OK)
  setUntrackedLoose(@Param('id') id: string, @Param('lineId') lineId: string, @Body() dto: SetUntrackedLooseDto, @Req() request: AuthenticatedRequest) {
    return this.dispatches.setUntrackedLoose(id, lineId, dto.quantity, sessionUser(request));
  }

  // Loose profiles: apply «loose first» again (e.g. after opening a bundle)
  // and prepare the assigned loose profiles without reading chips.
  @Roles('ADMIN', 'WAREHOUSE', 'ACCESSORIES')
  @Post('dispatches/:id/loose/refresh')
  @HttpCode(HttpStatus.OK)
  refreshLoose(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.dispatches.refreshLoose(id, sessionUser(request));
  }

  @Roles('ADMIN', 'WAREHOUSE', 'ACCESSORIES')
  @Post('dispatches/:id/loose/prepare')
  @HttpCode(HttpStatus.OK)
  prepareLoose(@Param('id') id: string, @Body() dto: PrepareLooseDto, @Req() request: AuthenticatedRequest) {
    return this.dispatches.prepareLoose(id, dto, sessionUser(request));
  }

  @Roles('ADMIN', 'WAREHOUSE', 'ACCESSORIES')
  @Post('dispatches/:id/loose/missing')
  @HttpCode(HttpStatus.OK)
  missingLoose(@Param('id') id: string, @Body() dto: MissingLooseDto, @Req() request: AuthenticatedRequest) {
    return this.dispatches.missingLoose(id, dto, sessionUser(request));
  }

  @Roles('ADMIN', 'WAREHOUSE', 'ACCESSORIES')
  @Post('dispatches/:id/confirm')
  @HttpCode(HttpStatus.OK)
  confirm(@Param('id') id: string, @Body() dto: ConfirmDispatchDto, @Req() request: AuthenticatedRequest) {
    return this.dispatches.confirm(id, dto.operationKey, sessionUser(request), dto.exitSignature);
  }

  // Whoever sees the dispatch writes in it, open or already closed.
  @Roles('ADMIN', 'SALES', 'WAREHOUSE', 'ACCESSORIES')
  @Post('dispatches/:id/comments')
  comment(@Param('id') id: string, @Body() dto: DispatchCommentDto, @Req() request: AuthenticatedRequest) {
    return this.dispatches.comment(id, dto, sessionUser(request));
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Post('dispatches/:id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(@Param('id') id: string, @Body() dto: ReasonDto, @Req() request: AuthenticatedRequest) {
    return this.dispatches.cancel(id, dto.reason, sessionUser(request));
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Post('dispatches/:id/reassign')
  @HttpCode(HttpStatus.OK)
  reassign(@Param('id') id: string, @Body() dto: ReassignDispatchDto, @Req() request: AuthenticatedRequest) {
    return this.dispatches.reassign(id, dto, sessionUser(request));
  }

  @Roles('ADMIN', 'WAREHOUSE', 'ACCESSORIES')
  @Post('dispatches/:id/incidents/:incidentId/resolve')
  @HttpCode(HttpStatus.OK)
  resolveIncident(
    @Param('id') id: string,
    @Param('incidentId') incidentId: string,
    @Body() dto: ResolveIncidentDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.dispatches.resolveIncident(id, incidentId, dto.resolution, sessionUser(request));
  }
}
