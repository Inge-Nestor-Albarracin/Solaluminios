import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { REFERENCE_CODE_PATTERN, normalizeReferenceCode } from '../catalog-codes.js';

export class CreateReferenceDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeReferenceCode(value) : value,
  )
  @IsString()
  @MaxLength(50)
  @Matches(REFERENCE_CODE_PATTERN, {
    message:
      'El código debe contener letras, números, los símbolos . _ / - o un espacio entre partes (p. ej. «703 CURVO»)',
  })
  code!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string | null;

  // Omitted or null: reference without family.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'familyId no puede estar vacío' })
  @MaxLength(50)
  familyId?: string | null;

  // Other families where it is also known (a hint on screen only).
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsOptional()
  @IsString()
  @MaxLength(200)
  familyHint?: string | null;

  // Supplier's / maker's code (shown for accessories; may repeat). Omitted:
  // kept; empty or null: removed.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value,
  )
  @IsOptional()
  @IsString()
  @MaxLength(50)
  supplierCode?: string | null;

  // Supplier or brand (YALE, PACKLINE…). Omitted: kept; empty or null: removed.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value,
  )
  @IsOptional()
  @IsString()
  @MaxLength(100)
  brand?: string | null;

  // Counted in the inventory (pilot); default false: sold without inventory.
  @IsOptional()
  @IsBoolean()
  stockTracked?: boolean;
}
