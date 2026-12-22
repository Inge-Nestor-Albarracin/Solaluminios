import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { MaterialOrigin } from '../../../generated/prisma/client.js';
import { MAX_CHIPLESS_ROWS } from '../chipless.js';

// One reviewed row of the stock without chip (docs/bitacora.md#inventario-sin-chip).
export class ChiplessRowDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  referenceId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  finishId!: string;

  @IsEnum(MaterialOrigin, { message: 'origin debe ser CHINA o NATIONAL' })
  origin!: MaterialOrigin;

  @IsInt({ message: 'La cantidad debe ser un número entero de perfiles' })
  @Min(1, { message: 'La cantidad debe ser mayor que cero' })
  @Max(1000000)
  quantity!: number;

  // The aisle of the warehouse (a retail store has none).
  @IsOptional()
  @IsString()
  @MaxLength(50)
  aisleId?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  rackNumber?: number;
}

export class SaveChiplessDto {
  // One UUID per list: sending it again returns what was saved.
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsUUID('all', { message: 'operationKey debe ser un UUID generado por el cliente' })
  operationKey!: string;

  @IsString()
  @IsNotEmpty({ message: 'Elige la bodega' })
  @MaxLength(50)
  inventoryLocationId!: string;

  // Supplier of the national rows (China takes the configured one).
  @IsOptional()
  @IsString()
  @MaxLength(50)
  nationalSupplierId?: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'No hay renglones para guardar' })
  @ArrayMaxSize(MAX_CHIPLESS_ROWS)
  @ValidateNested({ each: true })
  @Type(() => ChiplessRowDto)
  rows!: ChiplessRowDto[];
}
