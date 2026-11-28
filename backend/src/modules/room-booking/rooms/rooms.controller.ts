import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Permissions } from '../auth/permissions.decorator';
import { AuthUser, RoomPermission } from '../permissions';
import { CurrentUser } from '../auth/current-user.decorator';
import { RoomsService } from './rooms.service';
import {
  AvailabilityQueryDto,
  CreateRoomDto,
  RoomListQueryDto,
  RecommendQueryDto,
  TimetableQueryDto,
  UpdateRoomDto,
} from './rooms.dto';

@ApiTags('rooms')
@Controller('rooms')
export class RoomsController {
  constructor(private readonly roomsService: RoomsService) {}

  @Get('meta')
  meta(@CurrentUser() user: AuthUser) {
    return this.roomsService.meta(user);
  }

  @Get('timetable')
  timetable(@Query() query: TimetableQueryDto, @CurrentUser() user: AuthUser) {
    return this.roomsService.timetable(query, user);
  }

  @Get('availability')
  availability(@Query() query: AvailabilityQueryDto) {
    return this.roomsService.availability(query);
  }

  @Get('assistant')
  assistant(@CurrentUser() user: AuthUser) {
    return this.roomsService.assistant(user);
  }

  @Get('recommendations')
  recommendations(@Query() query: RecommendQueryDto, @CurrentUser() user: AuthUser) {
    return this.roomsService.recommend(query, user);
  }

  @Get()
  list(@Query() query: RoomListQueryDto, @CurrentUser() user: AuthUser) {
    return this.roomsService.list(query, user);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.roomsService.get(id, user);
  }

  @Post()
  @HttpCode(201)
  @Permissions(RoomPermission.ROOM_CREATE)
  create(@Body() dto: CreateRoomDto, @CurrentUser() user: AuthUser) {
    return this.roomsService.create(dto, user);
  }

  @Patch(':id')
  @Permissions(RoomPermission.ROOM_UPDATE)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRoomDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.roomsService.update(id, dto, user);
  }

  @Delete(':id')
  @Permissions(RoomPermission.ROOM_DELETE)
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.roomsService.remove(id, user);
  }
}
