import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, Req, UnauthorizedException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CostAccess, Roles } from '../auth/auth.metadata.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import {
  CreateUserDto,
  LoginEventQueryDto,
  ResetPasswordDto,
  UpdateUserActiveDto,
  UpdateUserCostAccessDto,
  UpdateUserLocationDto,
  UpdateUserRoleDto,
  UpdateUsernameDto,
} from './dto/user.dto.js';
import { UsersService } from './users.service.js';

@Roles('ADMIN')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  list() {
    return this.usersService.list();
  }

  // Logins, failed attempts and password changes (newest first).
  @Get('login-events')
  loginEvents(@Query() query: LoginEventQueryDto) {
    return this.usersService.loginEvents(query);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post()
  create(@Body() dto: CreateUserDto, @Req() request: AuthenticatedRequest) {
    return this.usersService.create(dto, actor(request));
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post(':id/reset-password')
  @HttpCode(HttpStatus.OK)
  resetPassword(@Param('id') id: string, @Body() dto: ResetPasswordDto, @Req() request: AuthenticatedRequest) {
    return this.usersService.resetPassword(id, dto.idNumber, actor(request));
  }

  @Patch(':id/username')
  setUsername(@Param('id') id: string, @Body() dto: UpdateUsernameDto, @Req() request: AuthenticatedRequest) {
    return this.usersService.setUsername(id, dto.username, actor(request));
  }

  @Patch(':id/active')
  setActive(
    @Param('id') id: string,
    @Body() dto: UpdateUserActiveDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.usersService.setActive(id, dto.active, actor(request));
  }

  @Patch(':id/location')
  setLocation(@Param('id') id: string, @Body() dto: UpdateUserLocationDto, @Req() request: AuthenticatedRequest) {
    return this.usersService.setLocation(id, dto.inventoryLocationId, actor(request));
  }

  @Patch(':id/role')
  setRole(
    @Param('id') id: string,
    @Body() dto: UpdateUserRoleDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.usersService.setRole(id, dto.role, actor(request), dto.accessoryAccess);
  }

  // Access to costs and margins of another administrator (the owner only).
  @CostAccess()
  @Patch(':id/cost-access')
  setCostAccess(@Param('id') id: string, @Body() dto: UpdateUserCostAccessDto, @Req() request: AuthenticatedRequest) {
    return this.usersService.setCostAccess(id, dto.costAccess, actor(request));
  }
}

function actor(request: AuthenticatedRequest) {
  if (!request.user) throw new UnauthorizedException();
  return request.user;
}
