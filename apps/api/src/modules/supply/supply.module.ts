import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module.js';
import { LotsService } from './lots.service.js';
import { PurchaseImportService } from './purchase-import.service.js';
import { PurchasesService } from './purchases.service.js';
import { SalePricesService } from './sale-prices.service.js';
import { SettingsService } from './settings.service.js';
import { SupplyController } from './supply.controller.js';
import { SuppliersService } from './suppliers.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [SupplyController],
  providers: [SettingsService, SuppliersService, LotsService, PurchasesService, PurchaseImportService, SalePricesService],
  exports: [SettingsService, LotsService],
})
export class SupplyModule {}
