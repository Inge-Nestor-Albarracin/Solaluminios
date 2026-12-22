import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { DECIMAL_PATTERN } from '../../../shared/money.js';
import { MAX_ACCESSORY_ROWS } from '../chipless-accessories.js';

// One reviewed row of the accessories without chip (docs/bitacora.md#accesorios-sin-chip).
export class ChiplessAccessoryRowDto {
  // An existing accessory, or the description of one to create.
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  referenceId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  newReference?: string;

  // An existing supplier, or the name of one to create as national.
  @IsOptional()
  @IsString()
  @MaxLength(50)
  supplierId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  supplierName?: string;

  // Units there are now; 0 = only cost and price.
  @IsInt({ message: 'La cantidad debe ser un número entero de unidades' })
  @Min(0)
  @Max(1000000)
  quantity!: number;

  // Colour of those units; without it, defaultFinishId.
  @IsOptional()
  @IsString()
  @MaxLength(50)
  finishId?: string;

  // Cost per unit without VAT (valor bruto).
  @IsString()
  @Matches(DECIMAL_PATTERN, { message: 'El valor bruto debe ser un número positivo' })
  cost!: string;

  // Public sale price per unit with VAT (valor neto).
  @IsString()
  @Matches(DECIMAL_PATTERN, { message: 'El valor neto debe ser un número positivo' })
  publicPrice!: string;
}

export class UndoChiplessAccessoriesDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Escribe por qué se deshace el cargue' })
  @IsNotEmpty({ message: 'Escribe por qué se deshace el cargue' })
  @MaxLength(300)
  reason!: string;
}

export class SaveChiplessAccessoriesDto {
  // One UUID per list: sending it again returns what was saved.
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsUUID('all', { message: 'operationKey debe ser un UUID generado por el cliente' })
  operationKey!: string;

  // Accessories warehouse of the units (required when a row has units).
  @IsOptional()
  @IsString()
  @MaxLength(50)
  inventoryLocationId?: string;

  // Colours that take the cost and the price (the screen sends every active
  // colour); the colours of the units are added.
  @IsArray()
  @ArrayMinSize(1, { message: 'Elige al menos un color para los precios' })
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  finishIds!: string[];

  // Colour of the rows with units and without colour.
  @IsOptional()
  @IsString()
  @MaxLength(50)
  defaultFinishId?: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'No hay renglones para guardar' })
  @ArrayMaxSize(MAX_ACCESSORY_ROWS)
  @ValidateNested({ each: true })
  @Type(() => ChiplessAccessoryRowDto)
  rows!: ChiplessAccessoryRowDto[];
}
