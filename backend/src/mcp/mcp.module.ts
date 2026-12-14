import { Module } from '@nestjs/common';
import { DemoModule } from '../demo/demo.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { McpController } from './mcp.controller';
import { McpService } from './mcp.service';

@Module({
  imports: [DemoModule, RealtimeModule],
  controllers: [McpController],
  providers: [McpService],
})
export class McpModule {}
