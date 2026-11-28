import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { DatabaseModule } from './config/database/database.module';
import { RoomBookingModule } from './modules/room-booking/room-booking.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    DatabaseModule,
    RoomBookingModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
