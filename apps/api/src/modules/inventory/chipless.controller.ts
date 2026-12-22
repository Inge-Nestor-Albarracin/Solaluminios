import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res, StreamableFile, UnauthorizedException, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { Roles } from '../auth/auth.metadata.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import { ChiplessService } from './chipless.service.js';
import { SaveChiplessDto } from './dto/chipless.dto.js';

const MAX_FILE_BYTES = 5 * 1024 * 1024;

// Stock without a chip (docs/bitacora.md#inventario-sin-chip): template, reading of
// the filled Excel (saves nothing) and the save of the reviewed rows.
@Controller('inventory/chipless')
@Roles('ADMIN', 'WAREHOUSE')
export class ChiplessController {
  constructor(private readonly chipless: ChiplessService) {}

  @Get('template')
  async template(@Res({ passthrough: true }) response: Response) {
    const file = await this.chipless.template();
    response.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="plantilla-inventario-sin-chip.xlsx"',
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(file);
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 5 } }))
  preview(@UploadedFile() file: { buffer: Buffer } | undefined, @Body('inventoryLocationId') inventoryLocationId: string | undefined) {
    return this.chipless.preview(file, inventoryLocationId);
  }

  // 201 saved now; 200 the same list sent again (replay).
  @Post()
  async save(@Body() dto: SaveChiplessDto, @Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: Response) {
    if (!request.user) throw new UnauthorizedException();
    const result = await this.chipless.save(dto, request.user);
    response.status(result.replayed ? HttpStatus.OK : HttpStatus.CREATED);
    return result;
  }
}
