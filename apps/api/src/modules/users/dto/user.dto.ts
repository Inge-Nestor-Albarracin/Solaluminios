import { Transform } from 'class-transformer';
import {
  IsBoolean, IsEmail, IsIn, IsInt, IsNotEmpty, IsOptional, IsString,
  Matches, Max, MaxLength, Min, MinLength, ValidateIf,
} from 'class-validator';
import { LoginEventType, UserRole } from '../../../generated/prisma/client.js';
import { ID_NUMBER_MESSAGE, ID_NUMBER_PATTERN, USERNAME_MESSAGE, USERNAME_PATTERN, normalizeLogin } from '../../auth/password-policy.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const toInt = ({ value }: { value: unknown }) => (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value);

// «Operador China» was retired on 22/12/2026: accounts that have it keep it,
// but nobody receives it any more.
const ASSIGNABLE_ROLES: UserRole[] = ['ADMIN', 'WAREHOUSE', 'SALES', 'READ_ONLY', 'BILLING', 'ACCESSORIES'];
const ROLE_MESSAGE = `role debe ser ${ASSIGNABLE_ROLES.join(', ')}`;

// New user: name, user name («pedro.alvarez») and the ID number as initial
// password (to be changed at the first login). E-mail optional.
export class CreateUserDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @Transform(normalizeLogin)
  @IsString()
  @MinLength(3, { message: USERNAME_MESSAGE })
  @MaxLength(50, { message: USERNAME_MESSAGE })
  @Matches(USERNAME_PATTERN, { message: USERNAME_MESSAGE })
  username!: string;

  @Transform(trim)
  @IsString()
  @Matches(ID_NUMBER_PATTERN, { message: ID_NUMBER_MESSAGE })
  idNumber!: string;

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() || undefined : value))
  @IsOptional()
  @IsEmail({}, { message: 'El correo no es válido' })
  @MaxLength(254)
  email?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsIn(ASSIGNABLE_ROLES, { message: ROLE_MESSAGE })
  role?: UserRole;

  // SALES only: «Ventas y accesorios».
  @IsOptional()
  @IsBoolean()
  accessoryAccess?: boolean;
}

// Back to the ID number as password (forgotten password): the user must
// change it again at the next login.
export class ResetPasswordDto {
  @Transform(trim)
  @IsString()
  @Matches(ID_NUMBER_PATTERN, { message: ID_NUMBER_MESSAGE })
  idNumber!: string;
}

export class UpdateUsernameDto {
  @Transform(normalizeLogin)
  @IsString()
  @MinLength(3, { message: USERNAME_MESSAGE })
  @MaxLength(50, { message: USERNAME_MESSAGE })
  @Matches(USERNAME_PATTERN, { message: USERNAME_MESSAGE })
  username!: string;
}

export class UpdateUserActiveDto {
  @IsBoolean()
  active!: boolean;
}

// Access to costs and margins of an administrator.
export class UpdateUserCostAccessDto {
  @IsBoolean()
  costAccess!: boolean;
}

// Location where a warehouse user works (dispatch assignment). null clears it.
export class UpdateUserLocationDto {
  @ValidateIf((_object, value: unknown) => value !== null)
  @IsString()
  @MaxLength(50)
  inventoryLocationId!: string | null;
}

export class UpdateUserRoleDto {
  @IsIn(ASSIGNABLE_ROLES, { message: ROLE_MESSAGE })
  role!: UserRole;

  // SALES only: «Ventas y accesorios». Sent with the role (absent = false).
  @IsOptional()
  @IsBoolean()
  accessoryAccess?: boolean;
}

export class LoginEventQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  userId?: string;

  @IsOptional()
  @IsIn(Object.values(LoginEventType))
  type?: LoginEventType;

  @Transform(toInt)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100000)
  page?: number;

  @Transform(toInt)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
