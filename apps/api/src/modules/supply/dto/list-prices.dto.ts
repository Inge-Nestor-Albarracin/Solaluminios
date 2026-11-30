import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import { MaterialOrigin } from '../../../generated/prisma/client.js';
import { DECIMAL_PATTERN } from '../../../shared/money.js';

const PRICE_MESSAGE = 'unitPrice debe ser un número decimal escrito como texto (por ejemplo "1250.50")';

// Price list of the profiles sold without inventory (ADMIN only).
export class ListPriceQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  referenceId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  finishId?: string;

  @IsOptional()
  @IsEnum(MaterialOrigin)
  origin?: MaterialOrigin;

  // Code or description of the reference (contains, accents ignored).
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class CreateListPriceDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  referenceId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  finishId!: string;

  @IsEnum(MaterialOrigin)
  origin!: MaterialOrigin;

  // Price per profile before VAT.
  @Matches(DECIMAL_PATTERN, { message: PRICE_MESSAGE })
  unitPrice!: string;
}

export class UpdateListPriceDto {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Matches(DECIMAL_PATTERN, { message: PRICE_MESSAGE })
  unitPrice?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean()
  active?: boolean;
}
