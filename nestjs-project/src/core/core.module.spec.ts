import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { CoreModule } from './core.module';

describe('CoreModule', () => {
  it('should compile and provide the database and the queue connection', async () => {
    const module = await Test.createTestingModule({
      imports: [
        CoreModule,
        BullModule.registerQueue({ name: 'core-module-spec' }),
      ],
    }).compile();

    expect(module.get(DataSource).isInitialized).toBe(true);
    const queue = module.get<Queue>(getQueueToken('core-module-spec'));
    await expect(queue.getJobCounts('waiting')).resolves.toEqual({
      waiting: 0,
    });
    // Prefixo próprio da suíte: o worker do Compose não enxerga estes jobs.
    expect(queue.opts.prefix).toBe('bull-test');

    await module.close();
  }, 30000);
});
