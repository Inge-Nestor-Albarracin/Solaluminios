import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { BUNDLE_REGISTRATION_TYPES, EPC_PATTERN, normalizeEpc } from './register-bundle.dto.js';

// Most serialized chips saved together (one transaction). Larger batches are
// sent in parts by the screen, each with its own key.
export const MAX_SERIAL_BATCH = 200;

const trimOrUndefined = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value);

// A batch of serialized chips read with the handheld, placed in one aisle
// (docs/bitacora.md#chips-serializados). Everything else comes from each chip.
export class SerialBatchDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsUUID('all', { message: 'operationKey debe ser un UUID generado por el cliente' })
  operationKey!: string;

  @IsString()
  @IsNotEmpty({ message: 'Elige la bodega o el almacén' })
  @MaxLength(50)
  inventoryLocationId!: string;

  // The aisle (warehouses); a retail store has none.
  @Transform(trimOrUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  aisleId?: string;

  // The rack (burro 1 to 12) of that aisle. Without it (older screens), the
  // aisle's rack 1.
  @Transform(trimOrUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  rackId?: string;

  @IsIn(BUNDLE_REGISTRATION_TYPES, { message: 'registrationType debe ser INITIAL_STOCK o ENTRY' })
  registrationType!: (typeof BUNDLE_REGISTRATION_TYPES)[number];

  // The chips are of material already loaded WITHOUT chip in this warehouse
  // (docs/bitacora.md#inventario-sin-chip): its profiles pass to the chip bundles.
  @IsOptional()
  @IsBoolean()
  fromChipless?: boolean;

  @Transform(({ value }: { value: unknown }) => (Array.isArray(value) ? value.map((epc) => normalizeEpc(epc)) : value))
  @IsArray()
  @ArrayMinSize(1, { message: 'Lee al menos un chip' })
  @ArrayMaxSize(MAX_SERIAL_BATCH, { message: `Máximo ${MAX_SERIAL_BATCH} chips por guardado` })
  @IsString({ each: true })
  @Matches(EPC_PATTERN, { each: true, message: 'Un chip solo puede contener letras y números, sin espacios' })
  epcs!: string[];
}
