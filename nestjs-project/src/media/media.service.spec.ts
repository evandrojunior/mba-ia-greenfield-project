import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { Test } from '@nestjs/testing';
import { InvalidMediaError } from './media.errors';
import { MediaService } from './media.service';

jest.mock('node:child_process', () => ({ spawn: jest.fn() }));

const URL_WITH_SIGNATURE =
  'http://minio:9000/bucket/videos/1/original?X-Amz-Credential=key&X-Amz-Signature=secret';

interface FakeRun {
  stdout?: string;
  stderr?: string;
  exitCode?: number | null;
  signal?: string;
  error?: Error;
}

/** Cada item responde a uma execução, na ordem. */
function mockRuns(...runs: FakeRun[]) {
  for (const run of runs) {
    jest.mocked(spawn).mockImplementationOnce(() => {
      const child = Object.assign(new EventEmitter(), {
        stdout: new EventEmitter(),
        stderr: new EventEmitter(),
      });
      setImmediate(() => {
        if (run.error) {
          child.emit('error', run.error);
          return;
        }
        child.stdout.emit('data', Buffer.from(run.stdout ?? ''));
        child.stderr.emit('data', Buffer.from(run.stderr ?? ''));
        child.emit(
          'close',
          run.signal ? null : (run.exitCode ?? 0),
          run.signal,
        );
      });
      return child as unknown as ReturnType<typeof spawn>;
    });
  }
}

const video = {
  codec_type: 'video',
  codec_name: 'h264',
  width: 1920,
  height: 1080,
  disposition: { attached_pic: 0 },
};
const audio = { codec_type: 'audio', codec_name: 'aac' };
const mp4 = {
  format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
  duration: '5.005000',
  size: '29844',
  bit_rate: '119376',
};

function probeOutput(streams: object[], format: object = mp4): string {
  return JSON.stringify({ streams, format });
}

async function captureError(promise: Promise<unknown>): Promise<Error> {
  return promise.then(
    () => {
      throw new Error('Expected a rejection');
    },
    (error: Error) => error,
  );
}

describe('MediaService', () => {
  let service: MediaService;

  beforeEach(async () => {
    jest.mocked(spawn).mockReset();
    const module = await Test.createTestingModule({
      providers: [MediaService],
    }).compile();
    service = module.get(MediaService);
  });

  describe('probe', () => {
    it('should read the metadata from the ffprobe output', async () => {
      mockRuns({ stdout: probeOutput([audio, video]) });

      await expect(service.probe(URL_WITH_SIGNATURE)).resolves.toEqual({
        durationSeconds: 5.005,
        width: 1920,
        height: 1080,
        videoCodec: 'h264',
        audioCodec: 'aac',
        bitrate: 119376,
        sizeBytes: 29844,
      });
    });

    it('should return a null audio codec when there is no audio', async () => {
      mockRuns({ stdout: probeOutput([video]) });

      await expect(service.probe(URL_WITH_SIGNATURE)).resolves.toMatchObject({
        audioCodec: null,
      });
    });

    it.each([90, -90, 270])(
      'should swap the dimensions of a video rotated by %i degrees',
      async (rotation) => {
        const rotated = { ...video, side_data_list: [{}, { rotation }] };
        mockRuns({ stdout: probeOutput([rotated]) });

        await expect(service.probe(URL_WITH_SIGNATURE)).resolves.toMatchObject({
          width: 1080,
          height: 1920,
        });
      },
    );

    it.each([
      ['no video stream', probeOutput([audio])],
      [
        'only a cover art',
        probeOutput([audio, { ...video, disposition: { attached_pic: 1 } }]),
      ],
      ['no duration', probeOutput([video], { ...mp4, duration: undefined })],
      [
        'a Matroska video codec outside WebM',
        probeOutput([video], { ...mp4, format_name: 'matroska,webm' }),
      ],
      [
        'a Matroska audio codec outside WebM',
        probeOutput([{ ...video, codec_name: 'vp9' }, audio], {
          ...mp4,
          format_name: 'matroska,webm',
        }),
      ],
    ])('should reject a file with %s', async (_case, stdout) => {
      mockRuns({ stdout });

      await expect(service.probe(URL_WITH_SIGNATURE)).rejects.toThrow(
        InvalidMediaError,
      );
    });

    it.each([
      [
        'invalid data',
        `${URL_WITH_SIGNATURE}: Invalid data found when processing input`,
      ],
      [
        'a demuxer outside the whitelist',
        `[hls @ 0xaa] Format not on whitelist 'mov,matroska'\n${URL_WITH_SIGNATURE}: Invalid argument`,
      ],
      [
        'offsets past the end of the file',
        `[http @ 0xaa] HTTP error 416 Requested Range Not Satisfiable\n${URL_WITH_SIGNATURE}: Invalid data found when processing input`,
      ],
    ])('should classify %s as invalid media', async (_case, stderr) => {
      mockRuns({ exitCode: 1, stderr });

      await expect(service.probe(URL_WITH_SIGNATURE)).rejects.toThrow(
        InvalidMediaError,
      );
    });

    it.each([
      [
        'an HTTP error',
        { exitCode: 1, stderr: 'Server returned 404 Not Found' },
      ],
      [
        'a refused connection',
        {
          exitCode: 1,
          stderr: '[tcp @ 0xaa] Connection to tcp://minio:9000 failed',
        },
      ],
      [
        'a connection cut while reading',
        {
          exitCode: 1,
          stderr:
            '[http @ 0xaa] Stream ends prematurely at 20000, should be 29844\nInvalid data found when processing input',
        },
      ],
      [
        'an incomplete result after a cut connection',
        {
          stdout: probeOutput([]),
          stderr: '[http @ 0xaa] Stream ends prematurely at 20000',
        },
      ],
      ['a timeout', { signal: 'SIGKILL' }],
    ])('should classify %s as transient', async (_case, run) => {
      mockRuns(run);

      const error = await captureError(service.probe(URL_WITH_SIGNATURE));

      expect(error).not.toBeInstanceOf(InvalidMediaError);
    });

    it('should not leak the presigned URL in error messages', async () => {
      mockRuns(
        {
          exitCode: 1,
          stderr: `${URL_WITH_SIGNATURE}: Invalid data found when processing input`,
        },
        { exitCode: 1, stderr: `${URL_WITH_SIGNATURE}: Server returned 403` },
        {
          error: Object.assign(new Error('spawn ffprobe ENOENT'), {
            code: 'ENOENT',
            spawnargs: [URL_WITH_SIGNATURE],
          }),
        },
      );

      for (let i = 0; i < 3; i++) {
        const error = await captureError(service.probe(URL_WITH_SIGNATURE));
        const everything = JSON.stringify(
          error,
          Object.getOwnPropertyNames(error),
        );
        expect(everything).not.toContain('X-Amz');
        expect(everything).not.toContain('secret');
      }
    });

    it('should not expose the environment to the child process', async () => {
      mockRuns({ stdout: probeOutput([video]) });

      await service.probe(URL_WITH_SIGNATURE);

      const options = jest.mocked(spawn).mock.calls[0][2];
      expect(options.env).toEqual({ PATH: process.env.PATH });
      expect(options.shell).toBeUndefined();
    });
  });

  describe('extractFrame', () => {
    it('should read the frame at 10% of the duration', async () => {
      mockRuns({ stdout: 'jpeg' });

      const frame = await service.extractFrame(URL_WITH_SIGNATURE, 50);

      expect(frame.toString()).toBe('jpeg');
      const args = jest.mocked(spawn).mock.calls[0][1];
      expect(args[args.indexOf('-ss') + 1]).toBe('5.000');
    });

    it('should fall back to the first frame when there is none at 10%', async () => {
      mockRuns({ stdout: '' }, { stdout: 'first' });

      const frame = await service.extractFrame(URL_WITH_SIGNATURE, 1);

      expect(frame.toString()).toBe('first');
      const args = jest.mocked(spawn).mock.calls[1][1];
      expect(args[args.indexOf('-ss') + 1]).toBe('0.000');
    });

    it('should reject a video without any decodable frame', async () => {
      mockRuns({ stdout: '' }, { stdout: '' });

      await expect(service.extractFrame(URL_WITH_SIGNATURE, 1)).rejects.toThrow(
        InvalidMediaError,
      );
    });

    it('should treat an empty frame after a cut connection as transient', async () => {
      mockRuns({ stderr: '[http @ 0xaa] Stream ends prematurely at 20000' });

      const error = await captureError(
        service.extractFrame(URL_WITH_SIGNATURE, 1),
      );

      expect(error).not.toBeInstanceOf(InvalidMediaError);
      expect(spawn).toHaveBeenCalledTimes(1);
    });
  });
});
