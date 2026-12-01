import { IsEnum } from 'class-validator';
import { MaterialOrigin } from '../../../generated/prisma/client.js';

// Serialized chips: which origin a 2-character code means (B1 = China).
export class SetEpcOriginCodeDto {
  @IsEnum(MaterialOrigin, { message: 'origin debe ser CHINA o NATIONAL' })
  origin!: MaterialOrigin;
}
