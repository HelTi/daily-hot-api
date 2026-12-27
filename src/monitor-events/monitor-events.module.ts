import { Module } from '@nestjs/common';
import { MonitorIngestBus } from './monitor-ingest.bus';

/**
 * 叶子事件桥模块：仅导出 MonitorIngestBus 单例，供抓取侧与监控侧解耦通信。
 */
@Module({
  providers: [MonitorIngestBus],
  exports: [MonitorIngestBus],
})
export class MonitorEventsModule {}
