import type { Queue } from 'bullmq';
import { VIDEO_JOBS } from '../videos/videos.constants';
import { waitUntil } from './wait-until';

/** O agendamento dispara um job assim que o módulo sobe; apagar a fila com ele ativo gera erro no worker. */
export async function stopScheduledCleanup(queue: Queue): Promise<void> {
  await queue.removeJobScheduler(VIDEO_JOBS.EXPIRE_UPLOADS);
  await waitUntil(async () => (await queue.getActiveCount()) === 0);
  await queue.obliterate({ force: true });
}
