import { DataSource } from 'typeorm';
import { CreateUsersAndChannels1775687773260 } from './migrations/1775687773260-CreateUsersAndChannels';
import { CreateAuthTokens1777579850478 } from './migrations/1777579850478-CreateAuthTokens';
import { CreateVideos1798482002162 } from './migrations/1798482002162-CreateVideos';
import {
  ALL_ENTITIES,
  createTestDataSource,
} from '../test/create-test-data-source';

const MANAGED_TABLES = [
  'users',
  'channels',
  'refresh_tokens',
  'verification_tokens',
  'videos',
];

const MANAGED_ENUMS = [
  'verification_tokens_type_enum',
  'videos_processing_status_enum',
  'videos_publication_status_enum',
];

const quote = (names: string[]) => names.map((n) => `"${n}"`).join(', ');

describe('Database migrations (integration)', () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES, {
      synchronize: false,
      migrations: [
        CreateUsersAndChannels1775687773260,
        CreateAuthTokens1777579850478,
        CreateVideos1798482002162,
      ],
    });

    await dataSource.initialize();

    // One statement per kind: parallel drops of tables linked by foreign keys deadlock.
    await dataSource.query(
      `DROP TABLE IF EXISTS ${quote([...MANAGED_TABLES, 'migrations'])} CASCADE`,
    );
    // Dropping the tables keeps the enum types, and the migrations would fail to recreate them.
    await dataSource.query(`DROP TYPE IF EXISTS ${quote(MANAGED_ENUMS)}`);
  });

  afterAll(async () => {
    // The second test undoes the last migration, leaving the videos table missing.
    // Re-apply so the shared DB is fully migrated when subsequent suites run.
    await dataSource.runMigrations();
    await dataSource.destroy();
  });

  it('should apply all migrations and create all five tables', async () => {
    const ranMigrations = await dataSource.runMigrations();

    expect(ranMigrations).toHaveLength(3);

    const result = await dataSource.query<{ table_name: string }[]>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name = ANY($1::text[])
       ORDER BY table_name`,
      [MANAGED_TABLES],
    );
    const tableNames = result.map((r) => r.table_name);
    expect(tableNames).toEqual([
      'channels',
      'refresh_tokens',
      'users',
      'verification_tokens',
      'videos',
    ]);
  });

  it('should revert the last migration and remove the videos table and its enums', async () => {
    await dataSource.undoLastMigration();

    const result = await dataSource.query<{ table_name: string }[]>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'videos'`,
    );
    expect(result).toHaveLength(0);

    const enums = await dataSource.query<{ typname: string }[]>(
      `SELECT typname FROM pg_type WHERE typname = ANY($1::text[])`,
      [MANAGED_ENUMS],
    );
    expect(enums.map((e) => e.typname)).toEqual([
      'verification_tokens_type_enum',
    ]);
  });
});
