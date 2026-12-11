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
import { Roles } from '../auth/auth.metadata.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import { CatalogService } from './catalog.service.js';
import { CreateReferenceDto } from './dto/create-reference.dto.js';
import { UpdateReferenceDto } from './dto/update-reference.dto.js';
import { CreateFinishDto } from './dto/create-finish.dto.js';
import { UpdateFinishDto } from './dto/update-finish.dto.js';
import { SetEpcOriginCodeDto } from './dto/epc-origin-code.dto.js';
import {
  CreateFamilyDto,
  ListFamiliesQueryDto,
  ListReferencesQueryDto,
  UpdateFamilyDto,
} from './dto/family.dto.js';

@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Post('references')
  createReference(@Body() dto: CreateReferenceDto) {
    return this.catalog.createReference(dto);
  }

  // Every role that reads the catalog, Accesorios included (its sales).
  @Roles('ADMIN', 'WAREHOUSE', 'SALES', 'READ_ONLY', 'ACCESSORIES')
  @Get('references')
  listReferences(@Query() query: ListReferencesQueryDto) {
    return this.catalog.listReferences(query);
  }

  // Every role that reads the catalog, Accesorios included (its sales).
  @Roles('ADMIN', 'WAREHOUSE', 'SALES', 'READ_ONLY', 'ACCESSORIES')
  @Get('references/:id')
  getReference(@Param('id') id: string) {
    return this.catalog.getReference(id);
  }

  @Patch('references/:id')
  updateReference(
    @Param('id') id: string,
    @Body() dto: UpdateReferenceDto,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.catalog.updateReference(id, dto, request.user.id);
  }

  // Every role that reads the catalog, Accesorios included (its sales).
  @Roles('ADMIN', 'WAREHOUSE', 'SALES', 'READ_ONLY', 'ACCESSORIES')
  @Get('families')
  listFamilies(@Query() query: ListFamiliesQueryDto) {
    return this.catalog.listFamilies(query);
  }

  @Post('families')
  createFamily(@Body() dto: CreateFamilyDto) {
    return this.catalog.createFamily(dto);
  }

  @Patch('families/:id')
  updateFamily(
    @Param('id') id: string,
    @Body() dto: UpdateFamilyDto,
  ) {
    return this.catalog.updateFamily(id, dto);
  }

  // Every role that reads the catalog, Accesorios included (its sales).
  @Roles('ADMIN', 'WAREHOUSE', 'SALES', 'READ_ONLY', 'ACCESSORIES')
  @Get('finishes')
  listFinishes() {
    return this.catalog.listFinishes();
  }

  // Serialized chips: origin codes. Reading for every role; writing ADMIN
  // only (RolesGuard default for routes without @Roles).
  @Get('epc-origin-codes')
  listEpcOriginCodes() {
    return this.catalog.listEpcOriginCodes();
  }

  @Patch('epc-origin-codes/:code')
  setEpcOriginCode(@Param('code') code: string, @Body() dto: SetEpcOriginCodeDto) {
    return this.catalog.setEpcOriginCode(code, dto.origin);
  }

  @Post('epc-origin-codes/:code/remove')
  @HttpCode(HttpStatus.OK)
  removeEpcOriginCode(@Param('code') code: string) {
    return this.catalog.removeEpcOriginCode(code);
  }

  @Post('finishes')
  createFinish(@Body() dto: CreateFinishDto) {
    return this.catalog.createFinish(dto);
  }

  @Patch('finishes/:id')
  updateFinish(
    @Param('id') id: string,
    @Body() dto: UpdateFinishDto,
  ) {
    return this.catalog.updateFinish(id, dto);
  }
}
