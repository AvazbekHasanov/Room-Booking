import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { BookingsService } from '../bookings/bookings.service';
import { OccupancyService } from './occupancy.service';

@Injectable()
export class OccupancyMaintenanceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OccupancyMaintenanceService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly occupancyService: OccupancyService,
    private readonly bookingsService: BookingsService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      this.occupancyService
        .tick()
        .then(() => this.bookingsService.refreshLifecycles())
        .catch((error) => {
          this.logger.error(error instanceof Error ? error.message : String(error));
        });
    }, 15_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
}
