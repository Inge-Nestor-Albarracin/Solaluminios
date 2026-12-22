import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ArrivalDatePrecision, MaterialOrigin } from '../../../generated/prisma/client.js';

export const BUNDLE_REGISTRATION_TYPES = ['INITIAL_STOCK', 'ENTRY'] as const;
export type BundleRegistrationType = (typeof BUNDLE_REGISTRATION_TYPES)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// Factory EPC as read by the UHF reader: kept as text so leading zeros are
// preserved. No fixed length is imposed yet.
export const normalizeEpc = (value: unknown) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

export const EPC_PATTERN = /^[A-Z0-9]+$/;

export class RegisterBundleDto {
  @Transform(({ value }: { value: unknown }) => normalizeEpc(value))
  @IsString()
  @IsNotEmpty({ message: 'El EPC es obligatorio' })
  @MaxLength(128)
  @Matches(EPC_PATTERN, {
    message: 'El EPC solo puede contener letras y números, sin espacios',
  })
  epc!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  referenceId!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  finishId!: string;

  // Whole profiles physically in the bundle.
  @IsInt({ message: 'La cantidad debe ser un número entero de perfiles' })
  @Min(1, { message: 'La cantidad debe ser mayor que cero' })
  @Max(1000000, { message: 'La cantidad máxima por paquete es 1.000.000 perfiles' })
  quantity!: number;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  inventoryLocationId!: string;

  // Only warehouses (bodegas) use racks; retail stores (almacenes) refuse
  // one. Required or refused by the location type, not here.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  rackId?: string;

  // The aisle: the screens send it instead of the rack (racks are hidden);
  // the bundle goes to the aisle's rack (docs/bitacora.md#pasillos-y-almacen).
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  aisleId?: string;

  @IsIn(BUNDLE_REGISTRATION_TYPES, {
    message: 'registrationType debe ser INITIAL_STOCK o ENTRY',
  })
  registrationType!: BundleRegistrationType;

  @IsEnum(ArrivalDatePrecision, {
    message: 'arrivalDatePrecision debe ser EXACT, MONTH o UNKNOWN',
  })
  arrivalDatePrecision!: ArrivalDatePrecision;

  // EXACT only. Calendar date YYYY-MM-DD of the physical arrival.
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'arrivalDate debe tener el formato AAAA-MM-DD',
  })
  arrivalDate?: string;

  // MONTH only.
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsInt()
  @Min(1900)
  @Max(9999)
  arrivalYear?: number;

  // MONTH only.
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(12)
  arrivalMonth?: number;

  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  // Provenance. Optional for compatibility: without it the origin stays
  // UNKNOWN (as before) and the bundle cannot fulfil sales until classified.
  // NATIONAL requires the supplier; CHINA without supplier uses the
  // configured Chinese supplier.
  @IsOptional()
  @IsEnum(MaterialOrigin, { message: 'origin debe ser CHINA o NATIONAL' })
  origin?: MaterialOrigin;

  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  supplierId?: string;

  // Material already loaded WITHOUT chip in this warehouse (docs/
  // bitacora.md#inventario-sin-chip): the same profiles leave the stock without chip.
  @IsOptional()
  @IsBoolean()
  fromChipless?: boolean;
}

// Upper bound of bundles saved in one batch (one transaction).
export const MAX_BATCH_SIZE = 50;

// Final save of the registration queue.
// Retry contract: the client generates one UUID per list and resends the same
// key if the response is lost. Same key + equivalent list returns the saved
// result (200, replayed) without creating anything; same key with a different
// list is rejected (409).
export class RegisterBundleBatchDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsUUID('all', { message: 'operationKey debe ser un UUID generado por el cliente' })
  operationKey!: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'La lista de paquetes está vacía' })
  @ArrayMaxSize(MAX_BATCH_SIZE, {
    message: `Máximo ${MAX_BATCH_SIZE} paquetes por guardado`,
  })
  @ValidateNested({ each: true })
  @Type(() => RegisterBundleDto)
  bundles!: RegisterBundleDto[];
}
