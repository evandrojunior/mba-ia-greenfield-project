import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';

/** Usuário confirmado com canal. O dono é `channel.user_id`. */
export async function createTestChannel(
  dataSource: DataSource,
): Promise<Channel> {
  const suffix = randomUUID().slice(0, 8);
  const users = dataSource.getRepository(User);
  const user = await users.save(
    users.create({
      email: `user_${suffix}@example.com`,
      password: 'hashed',
      is_confirmed: true,
    }),
  );
  const channels = dataSource.getRepository(Channel);
  return channels.save(
    channels.create({
      name: `Canal ${suffix}`,
      nickname: `canal_${suffix}`,
      user_id: user.id,
    }),
  );
}

export function buildTestVideo(
  channelId: string,
  overrides: Partial<Video> = {},
): Partial<Video> {
  const id = overrides.id ?? randomUUID();
  return {
    id,
    public_id: randomUUID().replaceAll('-', '').slice(0, 11),
    channel_id: channelId,
    title: 'Minhas férias',
    original_filename: 'Minhas férias.mp4',
    original_key: `videos/${id}/original`,
    ...overrides,
  };
}

export async function createTestVideo(
  dataSource: DataSource,
  channelId: string,
  overrides: Partial<Video> = {},
): Promise<Video> {
  const videos = dataSource.getRepository(Video);
  const data = buildTestVideo(channelId, overrides);
  await videos.insert(data);
  return videos.findOneByOrFail({ id: data.id });
}
