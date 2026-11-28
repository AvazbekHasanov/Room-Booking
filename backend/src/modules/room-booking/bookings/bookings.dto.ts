import { Transform, Type } from 'class-transformer';
import {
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
import { BOOKING_STATUSES } from '../permissions';

function trim(value: unknown) {
  return typeof value === 'string' ? value.trim() : value;
}

export class CreateBookingDto {
  @IsUUID()
  roomId: string;

  @IsDateString()
  date: string;

  @Transform(({ value }) => trim(value))
  @IsString()
  startHour: string;

  @Transform(({ value }) => trim(value))
  @IsString()
  endHour: string;

  @Transform(({ value }) => trim(value))
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  description: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5000)
  participantsCount: number;
}

export class BookingListQueryDto {
  @IsOptional()
  @IsIn(BOOKING_STATUSES as unknown as string[])
  status?: string;

  @IsOptional()
  @IsUUID()
  roomId?: string;

  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @IsOptional()
  @IsDateString()
  dateTo?: string;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @IsIn([
    'SCHEDULED',
    'ACTIVE',
    'POSSIBLY_FINISHED_EARLY',
    'POSSIBLE_NO_SHOW',
    'FINISHED_EARLY',
    'COMPLETED',
    'AUTO_RELEASED',
    'CANCELED',
  ])
  occupancyLifecycle?: string;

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

export class RejectBookingDto {
  @Transform(({ value }) => trim(value))
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  rejectedNote: string;
}

export class FinishBookingDto {
  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class CancelBookingDto {
  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(2000)
  cancellationNote?: string;
}
