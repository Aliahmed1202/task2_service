import { Controller, Get, Sse } from '@nestjs/common';
import { Observable } from 'rxjs';
import { LiveStatsPayload, StatsService } from './stats.service';

@Controller('api/stats')
export class StatsController {
  constructor(private readonly statsService: StatsService) {}

  @Sse('stream')
  streamStats(): Observable<{ data: LiveStatsPayload }> {
    return this.statsService.getStatsStream();
  }

  @Get('snapshot')
  getSnapshot(): LiveStatsPayload {
    return this.statsService.getSnapshot();
  }
}
