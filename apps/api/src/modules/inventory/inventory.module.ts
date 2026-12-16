import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module.js';
import { SupplyModule } from '../supply/supply.module.js';
import { InventoryController } from './inventory.controller.js';
import { InventoryOperationsService } from './inventory-operations.service.js';
import { InventoryQueriesService } from './inventory-queries.service.js';
import { InventoryService } from './inventory.service.js';
import { SerialBatchService } from './serial-batch.service.js';
import { EpcSerialService } from './epc-serial.service.js';
import { BundleAnnulService } from './bundle-annul.service.js';
import { ChiplessController } from './chipless.controller.js';
import { ChiplessService } from './chipless.service.js';

@Module({
  imports: [DatabaseModule, SupplyModule],
  controllers: [InventoryController, ChiplessController],
  providers: [InventoryService, InventoryQueriesService, InventoryOperationsService, EpcSerialService, SerialBatchService, BundleAnnulService, ChiplessService],
})
export class InventoryModule {}
