import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

// Fields sent with the Excel (multipart form, so they arrive as text).
export class UploadPackingListDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value))
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  // Arrival of the container, as printed on the chips.
  @Type(() => Number)
  @IsInt({ message: 'Elige el año de llegada' })
  @Min(2000)
  @Max(2099)
  arrivalYear!: number;

  @Type(() => Number)
  @IsInt({ message: 'Elige el mes de llegada' })
  @Min(1)
  @Max(12)
  arrivalMonth!: number;

  @Type(() => Number)
  @IsIn([1, 2], { message: 'Elige la quincena de llegada (1 o 2)' })
  arrivalHalf!: number;

  // Replace the packing list already uploaded for that fortnight.
  @Transform(({ value }: { value: unknown }) => (value === 'true' || value === true ? true : value === 'false' || value === false || value === undefined || value === '' ? false : value))
  @IsOptional()
  @IsBoolean()
  replace?: boolean;
}
