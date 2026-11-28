import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { Permissions } from '../auth/permissions.decorator';
import { SkipResponseInterceptor } from '../../../common/decorators/skip-response-interceptor.decorator';
import { AuthUser, BOOKING_REVIEW_PERMISSIONS, RoomPermission } from '../permissions';
import { CurrentUser } from '../auth/current-user.decorator';
import { UploadedAttachment } from './attachments.service';
import { BookingsService } from './bookings.service';
import {
  BookingListQueryDto,
  CancelBookingDto,
  CreateBookingDto,
  FinishBookingDto,
  RejectBookingDto,
} from './bookings.dto';

@ApiTags('bookings')
@Controller('bookings')
export class BookingsController {
  constructor(private readonly bookingsService: BookingsService) {}

  @Get('my')
  mine(@Query() query: BookingListQueryDto, @CurrentUser() user: AuthUser) {
    return this.bookingsService.mine(query, user);
  }

  @Get()
  @Permissions(...BOOKING_REVIEW_PERMISSIONS)
  all(@Query() query: BookingListQueryDto, @CurrentUser() user: AuthUser) {
    return this.bookingsService.all(query, user);
  }

  @Get(':id/attachment')
  @SkipResponseInterceptor()
  download(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
  ) {
    return this.bookingsService.download(id, user, res);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.bookingsService.get(id, user);
  }

  @Post()
  @HttpCode(201)
  @ApiConsumes('multipart/form-data', 'application/json')
  @UseInterceptors(
    FileInterceptor('attachment', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  create(
    @Body() dto: CreateBookingDto,
    @UploadedFile() file: UploadedAttachment | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    return this.bookingsService.create(dto, user, file);
  }

  @Post(':id/finish')
  @Permissions(RoomPermission.BOOKING_MANAGE)
  finish(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FinishBookingDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.bookingsService.finish(id, dto, user, false);
  }

  @Post(':id/confirm-early-finish')
  @Permissions(RoomPermission.BOOKING_MANAGE)
  confirmEarlyFinish(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FinishBookingDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.bookingsService.finish(id, dto, user, true);
  }

  @Patch(':id/cancel')
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelBookingDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.bookingsService.cancel(id, dto, user);
  }

  @Post(':id/approve')
  @Permissions(RoomPermission.BOOKING_APPROVE, RoomPermission.BOOKING_MANAGE)
  approve(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.bookingsService.approve(id, user);
  }

  @Post(':id/reject')
  @Permissions(
    RoomPermission.BOOKING_REJECT,
    RoomPermission.BOOKING_APPROVE,
    RoomPermission.BOOKING_MANAGE,
  )
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectBookingDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.bookingsService.reject(id, dto, user);
  }
}
