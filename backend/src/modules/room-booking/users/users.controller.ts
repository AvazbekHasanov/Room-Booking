import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Permissions } from '../auth/permissions.decorator';
import { AuthUser, RoomPermission } from '../permissions';
import { CurrentUser } from '../auth/current-user.decorator';
import { UsersService } from './users.service';
import {
  AssignPermissionDto,
  UpdateUserStateDto,
  UserListQueryDto,
} from './users.dto';

@ApiTags('users')
@Controller()
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('permissions')
  @Permissions(RoomPermission.USER_MANAGE)
  listPermissions() {
    return this.usersService.permissions();
  }

  @Get('users')
  @Permissions(RoomPermission.USER_MANAGE)
  list(@Query() query: UserListQueryDto) {
    return this.usersService.list(query);
  }

  @Get('users/:id')
  @Permissions(RoomPermission.USER_MANAGE)
  get(@Param('id', ParseIntPipe) id: number) {
    return this.usersService.get(id);
  }

  @Patch('users/:id/state')
  @Permissions(RoomPermission.USER_MANAGE)
  updateState(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateUserStateDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.usersService.updateState(id, dto, actor);
  }

  @Get('users/:id/permissions')
  @Permissions(RoomPermission.USER_MANAGE)
  userPermissions(@Param('id', ParseIntPipe) id: number) {
    return this.usersService.userPermissions(id);
  }

  @Post('users/:id/permissions')
  @Permissions(RoomPermission.USER_MANAGE)
  assignPermission(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AssignPermissionDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.usersService.assignPermission(id, dto, actor);
  }

  @Delete('users/:id/permissions/:permissionId')
  @Permissions(RoomPermission.USER_MANAGE)
  removePermission(
    @Param('id', ParseIntPipe) id: number,
    @Param('permissionId', ParseUUIDPipe) permissionId: string,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.usersService.removePermission(id, permissionId, actor);
  }
}
