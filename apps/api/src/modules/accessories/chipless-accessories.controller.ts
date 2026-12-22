import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Req, Res, StreamableFile, UnauthorizedException, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { CostAccess, Roles } from '../auth/auth.metadata.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import { ChiplessAccessoriesUndoService } from './chipless-accessories-undo.service.js';
import { ChiplessAccessoriesService } from './chipless-accessories.service.js';
import { SaveChiplessAccessoriesDto, UndoChiplessAccessoriesDto } from './dto/chipless-accessories.dto.js';

const MAX_FILE_BYTES = 5 * 1024 * 1024;

// Accessories without chip (docs/bitacora.md#accesorios-sin-chip): costs and prices,
// so the owner only (ADMIN with access to costs). Temporary module.
@Controller('accessories/chipless')
@Roles('ADMIN')
@CostAccess()
export class ChiplessAccessoriesController {
  constructor(
    private readonly chipless: ChiplessAccessoriesService,
    private readonly undoing: ChiplessAccessoriesUndoService,
  ) {}

  // Lists already loaded, to undo a wrong one.
  @Get('loads')
  loads() {
    return this.undoing.list();
  }

  @Get('loads/:key')
  undoPreview(@Param('key') key: string) {
    return this.undoing.preview(key);
  }

  @Post('loads/:key/undo')
  @HttpCode(HttpStatus.OK)
  undo(@Param('key') key: string, @Body() dto: UndoChiplessAccessoriesDto, @Req() request: AuthenticatedRequest) {
    if (!request.user) throw new UnauthorizedException();
    return this.undoing.undo(key, dto.reason, request.user);
  }

  @Get('template')
  async template(@Res({ passthrough: true }) response: Response) {
    const file = await this.chipless.template();
    response.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="plantilla-accesorios-sin-chip.xlsx"',
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(file);
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 5 } }))
  preview(@UploadedFile() file: { buffer: Buffer } | undefined) {
    return this.chipless.preview(file);
  }

  // 201 saved now; 200 the same list sent again (replay).
  @Post()
  async save(@Body() dto: SaveChiplessAccessoriesDto, @Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: Response) {
    if (!request.user) throw new UnauthorizedException();
    const result = await this.chipless.save(dto, request.user);
    response.status(result.replayed ? HttpStatus.OK : HttpStatus.CREATED);
    return result;
  }
}
