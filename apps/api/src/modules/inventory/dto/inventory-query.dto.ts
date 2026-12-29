import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 25;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// Query strings arrive as text; only plain digit strings become integers.
const toInt = ({ value }: { value: unknown }) =>
  typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

const optional = (_object: unknown, value: unknown) => value !== undefined;

export class PaginationQueryDto {
  @Transform(toInt)
  @ValidateIf(optional)
  @IsInt({ message: 'page debe ser un entero' })
  @Min(1)
  @Max(100000)
  page?: number;

  @Transform(toInt)
  @ValidateIf(optional)
  @IsInt({ message: 'pageSize debe ser un entero' })
  @Min(1)
  @Max(MAX_PAGE_SIZE, {
    message: `pageSize no puede ser mayor que ${MAX_PAGE_SIZE}`,
  })
  pageSize?: number;
}

// Optional entity ID used as a filter.
const IdField = () =>
  applyDecorators(
    Transform(trim),
    ValidateIf(optional),
    IsString(),
    IsNotEmpty(),
    MaxLength(50),
  );

export const BUNDLE_ORIGINS = ['CHINA', 'NATIONAL', 'UNKNOWN'] as const;

export class InventoryFiltersDto extends PaginationQueryDto {
  @IdField() familyId?: string;
  @IdField() referenceId?: string;
  @IdField() finishId?: string;
  @IdField() branchId?: string;
  @IdField() inventoryLocationId?: string;

  // true: only the stock loaded without a chip (SC-…); false: only bundles
  // with a chip (docs/bitacora.md#inventario-sin-chip).
  @Transform(toBoolean)
  @ValidateIf(optional)
  @IsBoolean({ message: 'chipless debe ser true o false' })
  chipless?: boolean;
}

export class ListBundlesQueryDto extends InventoryFiltersDto {
  @IdField() aisleId?: string;
  @IdField() rackId?: string;

  // true: only bundles with profiles; false: only empty bundles.
  @Transform(toBoolean)
  @ValidateIf(optional)
  @IsBoolean({ message: 'available debe ser true o false' })
  available?: boolean;

  // true: only bundles without provenance (origin unknown), for
  // administrative classification.
  @Transform(toBoolean)
  @ValidateIf(optional)
  @IsBoolean({ message: 'unclassified debe ser true o false' })
  unclassified?: boolean;

  // Provenance from the bundle's lot; UNKNOWN = not classified yet (no lot).
  @Transform(trim)
  @ValidateIf(optional)
  @IsIn(BUNDLE_ORIGINS, { message: 'origin debe ser CHINA, NATIONAL o UNKNOWN' })
  origin?: (typeof BUNDLE_ORIGINS)[number];

  @IdField() supplierId?: string;
}

export class InventorySummaryQueryDto extends InventoryFiltersDto {}
