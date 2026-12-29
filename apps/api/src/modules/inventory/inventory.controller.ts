import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import { Roles } from '../auth/auth.metadata.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import { HideProvenanceInterceptor, seesProvenance } from '../auth/provenance.js';
import {
  BundleAdjustmentDto,
  BundleExitBatchDto,
  BundleExitDto,
  BundleOpenDto,
  BundleAnnulDto,
  BundleTransferBatchDto,
  BundleTransferDto,
} from './dto/bundle-operation.dto.js';
import {
  InventorySummaryQueryDto,
  ListBundlesQueryDto,
  PaginationQueryDto,
} from './dto/inventory-query.dto.js';
import { LookupBundlesDto } from './dto/lookup-bundles.dto.js';
import {
  RegisterBundleBatchDto,
  RegisterBundleDto,
} from './dto/register-bundle.dto.js';
import { InventoryOperationsService } from './inventory-operations.service.js';
import { InventoryQueriesService } from './inventory-queries.service.js';
import { EpcSerialService } from './epc-serial.service.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { withAisleRack, withTransferRack } from '../locations/aisle-rack.js';
import { InventoryService } from './inventory.service.js';
import { SerialBatchService } from './serial-batch.service.js';
import { SerialBatchDto } from './dto/serial-batch.dto.js';
import { BundleAnnulService } from './bundle-annul.service.js';

@UseInterceptors(HideProvenanceInterceptor)
@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly inventory: InventoryService,
    private readonly queries: InventoryQueriesService,
    private readonly operations: InventoryOperationsService,
    private readonly serial: EpcSerialService,
    private readonly prisma: PrismaService,
    private readonly serialBatch: SerialBatchService,
    private readonly annuls: BundleAnnulService,
  ) {}

  // What a serialized chip says (reference, color, origin, profiles per
  // package, print date, consecutive), or null for a factory chip. Read-only.
  @Get('epc/:epc/serial')
  async decodeEpc(@Param('epc') epc: string) {
    return { decoded: await this.serial.decode(epc) };
  }

  // The responsible user always comes from the session, never from the body.
  @Roles('ADMIN', 'WAREHOUSE')
  @Post('bundles')
  async registerBundle(
    @Body() dto: RegisterBundleDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.inventory.registerBundle(await withAisleRack(this.prisma, dto), sessionUser(request));
  }

  // Final save of the registration queue: all bundles or none. 201 when
  // saved now, 200 when a retry with the same key replays the saved result.
  // A batch of serialized chips read with the handheld, placed in one aisle:
  // the complete ones are registered together; the rest come back with their
  // reason (docs/bitacora.md#chips-serializados). 201 saved now, 200 replay.
  @Roles('ADMIN', 'WAREHOUSE')
  @Post('bundles/serialized-batch')
  async registerSerialized(
    @Body() dto: SerialBatchDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    return withStatus(response, await this.serialBatch.register(dto, sessionUser(request)));
  }

  @Roles('ADMIN', 'WAREHOUSE')
  @Post('bundles/batch')
  async registerBundles(
    @Body() dto: RegisterBundleBatchDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    return withStatus(
      response,
      await this.inventory.registerBundles(
        await Promise.all(dto.bundles.map((bundle) => withAisleRack(this.prisma, bundle))),
        dto.operationKey,
        sessionUser(request),
      ),
    );
  }

  @Get('bundles')
  listBundles(@Query() query: ListBundlesQueryDto, @Req() request: AuthenticatedRequest) {
    if ((query.origin || query.supplierId) && !seesProvenance(request.user)) {
      throw new ForbiddenException('Solo el administrador filtra por origen o proveedor');
    }
    return this.queries.listBundles(query);
  }

  @Get('summary')
  summary(@Query() query: InventorySummaryQueryDto) {
    return this.queries.summary(query);
  }

  // Bulk RFID reading: read-only, so 200 and available to every role, like
  // the single-chip lookup below (POST only because of the list size; an
  // undecorated POST would be treated as an admin write by RolesGuard).
  @Roles('ADMIN', 'WAREHOUSE', 'SALES', 'READ_ONLY')
  @Post('bundles/lookup')
  @HttpCode(HttpStatus.OK)
  lookupBundles(@Body() dto: LookupBundlesDto) {
    return this.queries.lookupByEpcs(dto.epcs);
  }

  @Get('bundles/epc/:epc')
  getBundleByEpc(@Param('epc') epc: string) {
    return this.inventory.getBundleByEpc(epc);
  }

  @Get('bundles/:id')
  getBundle(@Param('id') id: string) {
    return this.inventory.getBundle(id);
  }

  @Get('bundles/:id/movements')
  listMovements(@Param('id') id: string, @Query() query: PaginationQueryDto) {
    return this.queries.listMovements(id, query);
  }

  // Operations answer 201 when applied and 200 when an equivalent retry
  // (same operationKey) is replayed without changing stock.
  @Roles('ADMIN', 'WAREHOUSE')
  @Post('bundles/:id/exit')
  async exit(
    @Param('id') id: string,
    @Body() dto: BundleExitDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    return withStatus(
      response,
      await this.operations.exit(id, dto, sessionUser(request)),
    );
  }

  // «Abrir paquete»: same roles as exits and transfers.
  @Roles('ADMIN', 'WAREHOUSE')
  @Post('bundles/:id/open')
  async open(
    @Param('id') id: string,
    @Body() dto: BundleOpenDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    return withStatus(
      response,
      await this.operations.open(id, dto, sessionUser(request)),
    );
  }

  // Several whole bundles to one destination: all or none. 201 when moved
  // now, 200 when a retry with the same key replays the saved result.
  @Roles('ADMIN', 'WAREHOUSE')
  @Post('bundles/transfer')
  async transferMany(
    @Body() dto: BundleTransferBatchDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    return withStatus(
      response,
      await this.operations.transferMany(await withTransferRack(this.prisma, dto), sessionUser(request)),
    );
  }

  @Roles('ADMIN', 'WAREHOUSE')
  @Post('bundles/:id/transfer')
  async transfer(
    @Param('id') id: string,
    @Body() dto: BundleTransferDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    return withStatus(
      response,
      await this.operations.transfer(id, await withTransferRack(this.prisma, dto), sessionUser(request)),
    );
  }

  // «Salida masiva»: ADMIN only (one bundle: also the warehouse).
  @Roles('ADMIN')
  @Post('bundles/exit')
  async exitMany(@Body() dto: BundleExitBatchDto, @Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: Response) {
    return withStatus(response, await this.operations.exitMany(dto, sessionUser(request)));
  }

  // «Anular registro» (docs/bitacora.md#anular-registro): bundles registered by
  // mistake are deleted, all or none, with an audit event. ADMIN only.
  @Roles('ADMIN')
  @Post('bundles/annul')
  annul(@Body() dto: BundleAnnulDto, @Req() request: AuthenticatedRequest) {
    return this.annuls.annul(dto, sessionUser(request));
  }

  @Roles('ADMIN')
  @Post('bundles/:id/adjustments')
  async adjust(
    @Param('id') id: string,
    @Body() dto: BundleAdjustmentDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    return withStatus(
      response,
      await this.operations.adjust(id, dto, sessionUser(request)),
    );
  }
}

function sessionUser(request: AuthenticatedRequest) {
  if (!request.user) throw new UnauthorizedException();
  return request.user;
}

function withStatus<T extends { replayed: boolean }>(response: Response, result: T) {
  response.status(result.replayed ? HttpStatus.OK : HttpStatus.CREATED);
  return result;
}
