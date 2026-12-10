import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module.js';
import { PackingListsController } from './packing-lists.controller.js';
import { PackingListsService } from './packing-lists.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [PackingListsController],
  providers: [PackingListsService],
})
export class PackingListsModule {}
