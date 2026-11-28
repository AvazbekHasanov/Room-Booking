import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  BOOKING_APPROVALS,
  BOOKING_TYPES,
  ROOM_TYPES,
} from '../permissions';

function trim(value: unknown) {
  return typeof value === 'string' ? value.trim() : value;
}

export class RoomListQueryDto {
  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(200)
  building?: string;

  @IsOptional()
  @IsIn(ROOM_TYPES as unknown as string[])
  roomType?: string;

  @IsOptional()
  @IsIn(BOOKING_TYPES as unknown as string[])
  bookingType?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeInactive?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

export class CreateRoomDto {
  @Transform(({ value }) => trim(value))
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  building: string;

  @Transform(({ value }) => trim(value))
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  roomNumber: string;

  @IsIn(ROOM_TYPES as unknown as string[])
  roomType: string;

  @IsIn(BOOKING_TYPES as unknown as string[])
  bookingType: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5000)
  capacity: number;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsIn(BOOKING_APPROVALS as unknown as string[])
  bookingApproval: string;
}

export class UpdateRoomDto {
  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  building?: string;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  roomNumber?: string;

  @IsOptional()
  @IsIn(ROOM_TYPES as unknown as string[])
  roomType?: string;

  @IsOptional()
  @IsIn(BOOKING_TYPES as unknown as string[])
  bookingType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5000)
  capacity?: number;

  @IsOptional()
  @Transform(({ value }) => (value === null ? null : trim(value)))
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsIn(BOOKING_APPROVALS as unknown as string[])
  bookingApproval?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn([0, 1])
  state?: number;
}

export class TimetableQueryDto {
  @IsDateString()
  date: string;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(200)
  building?: string;

  @IsOptional()
  @IsIn(ROOM_TYPES as unknown as string[])
  roomType?: string;

  @IsOptional()
  @IsIn(BOOKING_TYPES as unknown as string[])
  bookingType?: string;

  @IsOptional()
  @IsUUID()
  roomId?: string;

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

export class RecommendQueryDto {
  @IsDateString()
  date: string;

  @IsString()
  startHour: string;

  @IsString()
  endHour: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5000)
  participants: number;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(200)
  building?: string;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(20)
  floor?: string;

  @IsOptional()
  @IsIn(ROOM_TYPES as unknown as string[])
  roomType?: string;

  @IsOptional()
  @IsIn(BOOKING_TYPES as unknown as string[])
  bookingType?: string;

  @IsOptional()
  @IsIn(BOOKING_APPROVALS as unknown as string[])
  approval?: string;
}

export class AvailabilityQueryDto {
  @IsUUID()
  roomId: string;

  @IsDateString()
  date: string;

  @IsString()
  startHour: string;

  @IsString()
  endHour: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5000)
  participantsCount?: number;
}
