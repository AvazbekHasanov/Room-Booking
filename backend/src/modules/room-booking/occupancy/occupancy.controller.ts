import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { SkipResponseInterceptor } from '../../../common/decorators/skip-response-interceptor.decorator';
import { Permissions } from '../auth/permissions.decorator';
import { Public } from '../auth/public.decorator';
import {
  AgentStatusDto,
  AlertQueryDto,
  AssignDeviceDto,
  DeviceEventDto,
  HistoryQueryDto,
  MonitoringDto,
  ObjectBatchDto,
  RegisterCameraDto,
  VisitQueryDto,
  SimulatorActionDto,
  TimelineQueryDto,
  UpdateOccupancySettingsDto,
  VelxioEventDto,
} from './occupancy.dto';
import { OccupancyService } from './occupancy.service';

@Controller('occupancy/v1')
export class OccupancyController {
  constructor(private readonly occupancyService: OccupancyService) {}

  @Public()
  @Post('devices/events')
  ingest(
    @Headers('x-device-token') token: string | undefined,
    @Body() dto: DeviceEventDto,
  ) {
    return this.occupancyService.ingest(token, dto);
  }

  @Public()
  @Get('velxio/rooms')
  velxioRooms(@Headers('x-device-token') token: string | undefined) {
    return this.occupancyService.listVelxioRooms(token);
  }

  @Public()
  @Post('velxio/events')
  velxioEvent(
    @Headers('x-device-token') token: string | undefined,
    @Body() dto: VelxioEventDto,
  ) {
    return this.occupancyService.ingestVelxio(token, dto);
  }

  @Public()
  @Post('velxio/camera')
  velxioCamera(
    @Headers('x-device-token') token: string | undefined,
    @Req() request: Request,
  ) {
    return this.occupancyService.previewVelxioCamera(token, request);
  }

  @Public()
  @Get('agent/config')
  agentConfig(@Headers('x-device-token') token: string | undefined) {
    return this.occupancyService.agentConfig(token);
  }

  @Public()
  @Post('agent/status')
  agentStatus(
    @Headers('x-device-token') token: string | undefined,
    @Body() dto: AgentStatusDto,
  ) {
    return this.occupancyService.reportCamera(token, dto);
  }

  @Public()
  @Post('devices/objects')
  objects(
    @Headers('x-device-token') token: string | undefined,
    @Body() dto: ObjectBatchDto,
  ) {
    return this.occupancyService.recordObjects(token, dto);
  }

  @Public()
  @Post('devices/:deviceId/heartbeat')
  heartbeat(
    @Headers('x-device-token') token: string | undefined,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
  ) {
    return this.occupancyService.heartbeat(token, deviceId);
  }

  @Permissions('OCCUPANCY_VIEW', 'OCCUPANCY_MANAGE')
  @Get('rooms')
  rooms() {
    return this.occupancyService.rooms();
  }

  @Permissions('OCCUPANCY_VIEW', 'OCCUPANCY_MANAGE')
  @Get('rooms/:roomId/live')
  live(@Param('roomId', ParseUUIDPipe) roomId: string) {
    return this.occupancyService.cameraReport(roomId);
  }

  @Permissions('OCCUPANCY_VIEW', 'OCCUPANCY_MANAGE')
  @SkipResponseInterceptor()
  @Get('rooms/:roomId/frame')
  frame(
    @Param('roomId', ParseUUIDPipe) roomId: string,
    @Query('kind') kind: string | undefined,
    @Res() res: Response,
  ) {
    return this.occupancyService.streamCameraFrame(roomId, kind === 'original' ? 'original' : 'segmented', res);
  }

  @Permissions('OCCUPANCY_VIEW', 'OCCUPANCY_MANAGE')
  @Get('rooms/:roomId/history')
  history(
    @Param('roomId', ParseUUIDPipe) roomId: string,
    @Query() query: HistoryQueryDto,
  ) {
    return this.occupancyService.history(roomId, query.limit ?? 10, query.offset ?? 0, query.date);
  }

  @Permissions('OCCUPANCY_VIEW', 'OCCUPANCY_MANAGE')
  @Get('rooms/:roomId/visit')
  visit(
    @Param('roomId', ParseUUIDPipe) roomId: string,
    @Query() query: VisitQueryDto,
  ) {
    return this.occupancyService.visit(roomId, query);
  }

  @Permissions('OCCUPANCY_VIEW', 'OCCUPANCY_MANAGE')
  @Get('rooms/:roomId/timeline')
  timeline(
    @Param('roomId', ParseUUIDPipe) roomId: string,
    @Query() query: TimelineQueryDto,
  ) {
    return this.occupancyService.timeline(roomId, query.date.slice(0, 10));
  }

  @Permissions('OCCUPANCY_VIEW', 'OCCUPANCY_MANAGE')
  @Get('dashboard')
  dashboard() {
    return this.occupancyService.dashboard();
  }

  @Permissions('OCCUPANCY_VIEW', 'OCCUPANCY_MANAGE')
  @Get('insights')
  insights(@Query('from') from?: string, @Query('to') to?: string) {
    return this.occupancyService.insights(from, to);
  }

  @Permissions('OCCUPANCY_VIEW', 'OCCUPANCY_MANAGE')
  @Get('objects')
  objectActivity() {
    return this.occupancyService.objects();
  }

  @Get('items')
  items(@Query('label') label?: string) {
    return this.occupancyService.itemFinder(label);
  }

  @Permissions('OCCUPANCY_VIEW', 'OCCUPANCY_MANAGE')
  @Get('alerts')
  alerts(@Query() query: AlertQueryDto) {
    return this.occupancyService.alerts(query.status, query.limit ?? 10, query.offset ?? 0);
  }

  @Permissions('OCCUPANCY_MANAGE')
  @Post('alerts/:alertId/resolve')
  resolve(@Param('alertId', ParseUUIDPipe) alertId: string) {
    return this.occupancyService.resolveAlert(alertId);
  }

  @Permissions('OCCUPANCY_VIEW', 'OCCUPANCY_MANAGE')
  @Get('settings')
  settings() {
    return this.occupancyService.settings();
  }

  @Permissions('OCCUPANCY_MANAGE')
  @Patch('settings')
  updateSettings(@Body() dto: UpdateOccupancySettingsDto) {
    return this.occupancyService.updateSettings(dto);
  }

  @Permissions('OCCUPANCY_MANAGE')
  @Post('rooms/:roomId/device')
  assign(
    @Param('roomId', ParseUUIDPipe) roomId: string,
    @Body() dto: AssignDeviceDto,
  ) {
    return this.occupancyService.assignDevice({ ...dto, roomId });
  }

  @Permissions('OCCUPANCY_MANAGE')
  @Post('rooms/:roomId/device/token')
  rotate(@Param('roomId', ParseUUIDPipe) roomId: string) {
    return this.occupancyService.rotateToken(roomId);
  }

  @Permissions('OCCUPANCY_MANAGE')
  @Post('rooms/:roomId/camera')
  registerCamera(
    @Param('roomId', ParseUUIDPipe) roomId: string,
    @Body() dto: RegisterCameraDto,
  ) {
    return this.occupancyService.registerCamera(roomId, dto);
  }

  @Permissions('OCCUPANCY_MANAGE')
  @Post('rooms/:roomId/camera/monitoring')
  monitor(
    @Param('roomId', ParseUUIDPipe) roomId: string,
    @Body() dto: MonitoringDto,
  ) {
    return this.occupancyService.setMonitoring(roomId, dto);
  }

  @Permissions('OCCUPANCY_MANAGE')
  @Post('rooms/:roomId/simulator')
  simulate(
    @Param('roomId', ParseUUIDPipe) roomId: string,
    @Body() dto: SimulatorActionDto,
  ) {
    return this.occupancyService.simulate(roomId, dto);
  }

  @Permissions('OCCUPANCY_MANAGE')
  @Post('maintenance/tick')
  tick() {
    return this.occupancyService.tick();
  }
}
