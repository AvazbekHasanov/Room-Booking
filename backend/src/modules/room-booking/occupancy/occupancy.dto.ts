import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  ValidateNested,
  IsUUID,
  ArrayMaxSize,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class DeviceEventDto {
  @IsIn(['PERSON_DETECTED', 'NO_PERSON_DETECTED', 'PERSON_LEFT'])
  eventType: 'PERSON_DETECTED' | 'NO_PERSON_DETECTED' | 'PERSON_LEFT';

  @IsDateString()
  detectedAt: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1)
  confidence?: number;

  @IsIn(['REAL_DEVICE', 'SIMULATOR', 'MACBOOK_CAMERA'])
  source: 'REAL_DEVICE' | 'SIMULATOR' | 'MACBOOK_CAMERA';

  @IsIn(['REAL_INFERENCE', 'SYNTHETIC_SIGNAL', 'REAL_AI'])
  inferenceMode: 'REAL_INFERENCE' | 'SYNTHETIC_SIGNAL' | 'REAL_AI';

  @IsOptional()
  @IsString()
  @MaxLength(40)
  modelName?: string;

  @IsOptional()
  @IsUUID()
  roomId?: string;
}

export class RegisterCameraDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(8)
  cameraIndex?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.05)
  @Max(0.99)
  confidenceThreshold?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  detectionIntervalSeconds?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(120)
  absenceGraceSeconds?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(600)
  observationIntervalSeconds?: number;
}

export class MonitoringDto {
  @IsBoolean()
  enabled: boolean;
}

export class VisitQueryDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date: string;

  @Matches(/^\d{2}:\d{2}$/)
  start: string;

  @Matches(/^\d{2}:\d{2}$/)
  end: string;
}

export class ObjectSightingDto {
  @Matches(/^[a-z][a-z0-9 ]{0,39}$/)
  label: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1)
  confidence: number;

  @IsIn(['SEEN', 'STILL_PRESENT', 'GONE'])
  sightingType: 'SEEN' | 'STILL_PRESENT' | 'GONE';

  @IsIn(['ITEM', 'FIXTURE'])
  category: 'ITEM' | 'FIXTURE';
}

export class ObjectBatchDto {
  @IsDateString()
  detectedAt: string;

  @IsString()
  @MaxLength(40)
  modelName: string;

  @IsBoolean()
  personPresent: boolean;

  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => ObjectSightingDto)
  objects: ObjectSightingDto[];
}

export class AgentStatusDto {
  @IsBoolean()
  cameraOk: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  fps?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1)
  lastConfidence?: number;
}

export class HistoryQueryDto {
  @IsOptional()
  @IsDateString()
  date?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

export class TimelineQueryDto {
  @IsDateString()
  date: string;
}

export class AlertQueryDto {
  @IsOptional()
  @IsIn(['OPEN', 'RESOLVED'])
  status?: 'OPEN' | 'RESOLVED';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

export class AssignDeviceDto {
  @IsOptional()
  @IsUUID()
  roomId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;
}

export class SimulatorActionDto {
  @IsIn(['start', 'stop', 'present', 'absent'])
  action: 'start' | 'stop' | 'present' | 'absent';
}

export class VelxioEventDto {
  @IsUUID()
  roomId: string;

  @IsIn(['PERSON_DETECTED', 'PERSON_LEFT'])
  eventType: 'PERSON_DETECTED' | 'PERSON_LEFT';

  @IsDateString()
  detectedAt: string;
}

export class UpdateOccupancySettingsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(30)
  @Max(3600)
  periodicIntervalSeconds?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3600)
  heartbeatTimeoutSeconds?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(180)
  noShowGraceMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(180)
  overstayGraceMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(180)
  earlyArrivalMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(7)
  @Max(3650)
  retentionDays?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(240)
  earlyFinishVacancyMinutes?: number;

  @IsOptional()
  @IsBoolean()
  earlyFinishAlertsEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  autoNoShowReleaseEnabled?: boolean;
}
