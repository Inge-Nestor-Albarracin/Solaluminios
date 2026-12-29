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
  Res,
  StreamableFile,
  UnauthorizedException,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { CostAccess, Roles } from '../auth/auth.metadata.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import {
  AssignBundlesDto,
  CreateOpeningLotDto,
  CreateSalePriceDto,
  CreateSupplierDto,
  LotQueryDto,
  PurchaseQueryDto,
  SalePriceQueryDto,
  SavePurchaseDto,
  SupplierQueryDto,
  UpdateSettingsDto,
  UpdateSupplierDto,
} from './dto/supply.dto.js';
import { LotsService } from './lots.service.js';
import { PurchaseImportService } from './purchase-import.service.js';
import { PurchasesService } from './purchases.service.js';
import { SalePricesService } from './sale-prices.service.js';
import { SettingsService } from './settings.service.js';
import { SuppliersService } from './suppliers.service.js';

// A purchase Excel is a few dozen KB; 5 MB leaves room without letting a huge
// file reach memory (same limit as the packing list).
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

function sessionUser(request: AuthenticatedRequest) {
  if (!request.user) throw new UnauthorizedException();
  return request.user;
}

// Suppliers are visible to the roles that choose them in forms; managing
// them, settings, lots, costs, purchases and sale prices is ADMIN only.
@Controller()
export class SupplyController {
  constructor(
    private readonly suppliers: SuppliersService,
    private readonly settings: SettingsService,
    private readonly lots: LotsService,
    private readonly purchases: PurchasesService,
    private readonly purchaseImport: PurchaseImportService,
    private readonly salePrices: SalePricesService,
  ) {}

  // Only the administrator sees where the stock comes from; the warehouse and
  // Accesorios choose the supplier of what they register.
  @Roles('ADMIN', 'WAREHOUSE', 'ACCESSORIES')
  @Get('suppliers')
  listSuppliers(@Query() query: SupplierQueryDto) {
    return this.suppliers.list(query);
  }

  // Who China entries are assigned to (name only), for the entry forms.
  @Roles('ADMIN', 'WAREHOUSE')
  @Get('suppliers/china')
  chinaSupplier() {
    return this.settings.chinaSupplier();
  }

  @Roles('ADMIN')
  @Post('suppliers')
  createSupplier(@Body() dto: CreateSupplierDto) {
    return this.suppliers.create(dto);
  }

  @Roles('ADMIN')
  @Patch('suppliers/:id')
  updateSupplier(@Param('id') id: string, @Body() dto: UpdateSupplierDto) {
    return this.suppliers.update(id, dto);
  }

  @Roles('ADMIN')
  @Get('supply/settings')
  getSettings() {
    return this.settings.view();
  }

  @Roles('ADMIN')
  @Patch('supply/settings')
  updateSettings(@Body() dto: UpdateSettingsDto, @Req() request: AuthenticatedRequest) {
    return this.settings.update(dto, sessionUser(request).id);
  }

  // Sale prices on a purchase line (cost and profit): ADMIN only. Sales
  // receive the enabled price through GET /sales/price, without cost.
  @Roles('ADMIN')
  @CostAccess()
  @Get('sale-prices')
  listSalePrices(@Query() query: SalePriceQueryDto) {
    return this.salePrices.list(query);
  }

  @Roles('ADMIN')
  @CostAccess()
  @Post('sale-prices')
  createSalePrice(@Body() dto: CreateSalePriceDto, @Req() request: AuthenticatedRequest) {
    return this.salePrices.create(dto, sessionUser(request));
  }

  @Roles('ADMIN')
  @CostAccess()
  @Post('sale-prices/:id/enable')
  @HttpCode(HttpStatus.OK)
  enableSalePrice(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.salePrices.enable(id, sessionUser(request));
  }

  @Roles('ADMIN')
  @CostAccess()
  @Post('sale-prices/:id/disable')
  @HttpCode(HttpStatus.OK)
  disableSalePrice(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.salePrices.disable(id, sessionUser(request));
  }

  @Roles('ADMIN')
  @CostAccess()
  @Get('lots')
  listLots(@Query() query: LotQueryDto) {
    return this.lots.list(query);
  }

  @Roles('ADMIN')
  @CostAccess()
  @Get('lots/unclassified')
  unclassified() {
    return this.lots.unclassified();
  }

  @Roles('ADMIN')
  @CostAccess()
  @Post('lots/opening')
  createOpeningLot(@Body() dto: CreateOpeningLotDto, @Req() request: AuthenticatedRequest) {
    return this.lots.createOpening(dto, sessionUser(request));
  }

  @Roles('ADMIN')
  @CostAccess()
  @Post('lots/:id/bundles')
  @HttpCode(HttpStatus.OK)
  assignBundles(@Param('id') id: string, @Body() dto: AssignBundlesDto, @Req() request: AuthenticatedRequest) {
    return this.lots.assignBundles(id, dto, sessionUser(request));
  }

  @Roles('ADMIN')
  @CostAccess()
  @Get('purchases')
  listPurchases(@Query() query: PurchaseQueryDto) {
    return this.purchases.list(query);
  }

  // Purchase from Excel (docs/bitacora.md#compras-y-precios-de-venta): the template to fill…
  @Roles('ADMIN')
  @CostAccess()
  @Get('purchases/import/template')
  async purchaseTemplate(@Res({ passthrough: true }) response: Response) {
    const file = await this.purchaseImport.template();
    response.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="plantilla-compra.xlsx"',
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(file);
  }

  // …and the reading of the filled file, with suggested fixes. Saves nothing:
  // the draft is then saved with POST /purchases.
  @Roles('ADMIN')
  @CostAccess()
  @Post('purchases/import')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_BYTES, files: 1, fields: 5 } }))
  previewPurchaseImport(@UploadedFile() file: { buffer: Buffer } | undefined) {
    return this.purchaseImport.preview(file);
  }

  @Roles('ADMIN')
  @CostAccess()
  @Get('purchases/:id')
  getPurchase(@Param('id') id: string) {
    return this.purchases.get(id);
  }

  @Roles('ADMIN')
  @CostAccess()
  @Post('purchases')
  createPurchase(@Body() dto: SavePurchaseDto, @Req() request: AuthenticatedRequest) {
    return this.purchases.create(dto, sessionUser(request));
  }

  @Roles('ADMIN')
  @CostAccess()
  @Patch('purchases/:id')
  updatePurchase(@Param('id') id: string, @Body() dto: SavePurchaseDto, @Req() request: AuthenticatedRequest) {
    return this.purchases.update(id, dto, sessionUser(request));
  }

  @Roles('ADMIN')
  @CostAccess()
  @Post('purchases/:id/confirm')
  @HttpCode(HttpStatus.OK)
  confirmPurchase(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.purchases.confirm(id, sessionUser(request));
  }
}
