import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Req, UnauthorizedException, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Roles } from '../auth/auth.metadata.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import { PackingListsService } from './packing-lists.service.js';
import { UploadPackingListDto } from './upload-packing-list.dto.js';

// A packing list Excel is a few dozen KB; 5 MB leaves room without letting a
// huge file reach memory.
const MAX_FILE_BYTES = 5 * 1024 * 1024;

// Packing lists of containers: upload the Excel, then compare it with the
// chips registered (docs/bitacora.md#packing-list). Warehouse and administrator.
@Controller('packing-lists')
@Roles('ADMIN', 'WAREHOUSE')
export class PackingListsController {
  constructor(private readonly packingLists: PackingListsService) {}

  @Get()
  list() {
    return this.packingLists.list();
  }

  @Get(':id')
  detail(@Param('id') id: string) {
    return this.packingLists.detail(id);
  }

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 10 } }))
  upload(
    @UploadedFile() file: { buffer: Buffer; originalname?: string } | undefined,
    @Body() dto: UploadPackingListDto,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.packingLists.upload(file, dto, request.user);
  }

  // The container is done: keeps the bundles registered so far.
  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  close(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    if (!request.user) throw new UnauthorizedException();
    return this.packingLists.close(id, request.user);
  }

  @Post(':id/reopen')
  @Roles('ADMIN')
  @HttpCode(HttpStatus.OK)
  reopen(@Param('id') id: string) {
    return this.packingLists.reopen(id);
  }

  // Only the list of what should arrive: the inventory is not touched.
  @Post(':id/remove')
  @Roles('ADMIN')
  @HttpCode(HttpStatus.OK)
  remove(@Param('id') id: string) {
    return this.packingLists.remove(id);
  }
}
