import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module.js';
import { AccessoriesController } from './accessories.controller.js';
import { AccessoriesService } from './accessories.service.js';
import { ChiplessAccessoriesController } from './chipless-accessories.controller.js';
import { ChiplessAccessoriesUndoService } from './chipless-accessories-undo.service.js';
import { ChiplessAccessoriesService } from './chipless-accessories.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [AccessoriesController, ChiplessAccessoriesController],
  providers: [AccessoriesService, ChiplessAccessoriesService, ChiplessAccessoriesUndoService],
})
export class AccessoriesModule {}
