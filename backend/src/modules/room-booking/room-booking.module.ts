import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { RoomJwtAuthGuard } from './auth/jwt-auth.guard';
import { RoomPermissionsGuard } from './auth/permissions.guard';
import { AuthRepository } from './auth/auth.repository';
import { AuthService } from './auth/auth.service';
import { RoomAuthController } from './auth/auth.controller';
import { RoomBootstrapService } from './bootstrap.service';
import { UsersRepository } from './users/users.repository';
import { UsersService } from './users/users.service';
import { UsersController } from './users/users.controller';
import { RoomsRepository } from './rooms/rooms.repository';
import { RoomsService } from './rooms/rooms.service';
import { RoomsController } from './rooms/rooms.controller';
import { BookingsRepository } from './bookings/bookings.repository';
import { BookingsService } from './bookings/bookings.service';
import { BookingsController } from './bookings/bookings.controller';
import { AttachmentsService } from './bookings/attachments.service';
import { DashboardService } from './dashboard/dashboard.service';
import { DashboardController } from './dashboard/dashboard.controller';
import { OccupancyRepository } from './occupancy/occupancy.repository';
import { OccupancyService } from './occupancy/occupancy.service';
import { OccupancyController } from './occupancy/occupancy.controller';
import { OccupancyMaintenanceService } from './occupancy/occupancy-maintenance.service';

@Module({
  imports: [
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const secret = configService.get<string>('JWT_SECRET');
        if (!secret) {
          throw new Error(
            'JWT_SECRET is not set. Please define it in environment variables',
          );
        }
        return {
          secret,
          signOptions: {
            expiresIn: '12h',
            algorithm: 'HS256' as const,
          },
        };
      },
    }),
  ],
  controllers: [
    RoomAuthController,
    UsersController,
    RoomsController,
    BookingsController,
    DashboardController,
    OccupancyController,
  ],
  providers: [
    AuthRepository,
    AuthService,
    RoomBootstrapService,
    UsersRepository,
    UsersService,
    RoomsRepository,
    RoomsService,
    BookingsRepository,
    BookingsService,
    AttachmentsService,
    DashboardService,
    OccupancyRepository,
    OccupancyService,
    OccupancyMaintenanceService,
    RoomJwtAuthGuard,
    RoomPermissionsGuard,
    { provide: APP_GUARD, useClass: RoomJwtAuthGuard },
    { provide: APP_GUARD, useClass: RoomPermissionsGuard },
  ],
})
export class RoomBookingModule {}
