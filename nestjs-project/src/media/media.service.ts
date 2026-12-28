import { spawn } from 'node:child_process';
import { Injectable } from '@nestjs/common';
import { InvalidMediaError } from './media.errors';

export interface MediaMetadata {
  durationSeconds: number;
  width: number;
  height: number;
  videoCodec: string;
  /** `null` quando o vídeo não tem áudio. */
  audioCodec: string | null;
  bitrate: number | null;
  sizeBytes: number | null;
}

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  disposition?: { attached_pic?: number };
  side_data_list?: { rotation?: number }[];
}

interface ProbeOutput {
  streams?: ProbeStream[];
  format?: {
    format_name?: string;
    duration?: string;
    size?: string;
    bit_rate?: string;
  };
}

interface CommandResult {
  exitCode: number | null;
  stdout: Buffer;
  stderr: string;
}

const PROBE_TIMEOUT_MS = 60_000;
const FRAME_TIMEOUT_MS = 120_000;
const MAX_STDERR_LENGTH = 64 * 1024;
const MAX_ERROR_DETAIL_LENGTH = 500;

/** Demuxers de MP4/MOV e WebM. Playlists e listas de arquivos ficam de fora, porque apontam para outros endereços. */
const ALLOWED_DEMUXERS = 'mov,matroska';
/** O demuxer é o mesmo para MKV e WebM; o que os separa é o codec. */
const WEBM_CODECS = ['vp8', 'vp9', 'av1', 'vorbis', 'opus'];

const FRAME_POSITION = 0.1;

const INVALID_MEDIA_PATTERN =
  /Invalid data found when processing input|Format not on whitelist|HTTP error 416/;
/**
 * Com a conexão cortada, o FFmpeg também diz "Invalid data", então o erro de
 * transporte tem prioridade. O 416 fica de fora: é o arquivo vazio, ou truncado
 * e apontando para além do próprio fim.
 */
const TRANSPORT_ERROR_PATTERN =
  /\[(?:https?|tcp|tls) @ [^\]]*\] (?!HTTP error 416)/;

@Injectable()
export class MediaService {
  async probe(url: string): Promise<MediaMetadata> {
    const { exitCode, stdout, stderr } = await this.run(
      'ffprobe',
      [
        ...this.inputOptions(url),
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        '-i',
        url,
      ],
      PROBE_TIMEOUT_MS,
    );
    if (exitCode !== 0) {
      throw this.toError('ffprobe', exitCode, stderr);
    }
    return this.parseMetadata(
      JSON.parse(stdout.toString()) as ProbeOutput,
      stderr,
    );
  }

  /** JPEG do frame a 10% da duração. */
  async extractFrame(url: string, durationSeconds: number): Promise<Buffer> {
    const frame = await this.readFrameAt(url, durationSeconds * FRAME_POSITION);
    if (frame.length > 0) return frame;

    // Com poucos frames, pode não haver nenhum depois desse instante.
    const firstFrame = await this.readFrameAt(url, 0);
    if (firstFrame.length > 0) return firstFrame;
    throw new InvalidMediaError('no decodable frame');
  }

  private async readFrameAt(url: string, seconds: number): Promise<Buffer> {
    const { exitCode, stdout, stderr } = await this.run(
      'ffmpeg',
      [
        '-nostdin',
        ...this.inputOptions(url),
        '-ss',
        seconds.toFixed(3),
        '-i',
        url,
        // `V` ignora capas embutidas, que também são streams de vídeo.
        '-map',
        '0:V:0',
        '-frames:v',
        '1',
        '-c:v',
        'mjpeg',
        '-f',
        'image2pipe',
        'pipe:1',
      ],
      FRAME_TIMEOUT_MS,
    );
    const interrupted =
      stdout.length === 0 && TRANSPORT_ERROR_PATTERN.test(stderr);
    if (exitCode !== 0 || interrupted) {
      throw this.toError('ffmpeg', exitCode, stderr);
    }
    return stdout;
  }

  private inputOptions(url: string): string[] {
    return [
      // Em `error`, o FFmpeg não informa o código HTTP, e o 416 precisa ser reconhecido.
      '-v',
      'warning',
      '-protocol_whitelist',
      new URL(url).protocol === 'https:' ? 'https,tls,tcp' : 'http,tcp',
      '-format_whitelist',
      ALLOWED_DEMUXERS,
    ];
  }

  private parseMetadata(
    { streams = [], format = {} }: ProbeOutput,
    stderr: string,
  ): MediaMetadata {
    const video = streams.find(
      ({ codec_type, disposition }) =>
        codec_type === 'video' && !disposition?.attached_pic,
    );
    const audio = streams.find(({ codec_type }) => codec_type === 'audio');
    const duration = this.toNumber(format.duration);

    if (!video?.codec_name || !video.width || !video.height) {
      throw this.rejection('no video stream', stderr);
    }
    if (!duration) {
      throw this.rejection('no duration', stderr);
    }
    if (format.format_name?.includes('matroska')) {
      const unsupported = [video, audio].find(
        (stream) => stream && !WEBM_CODECS.includes(stream.codec_name ?? ''),
      );
      if (unsupported) {
        throw new InvalidMediaError('codec not allowed in WebM');
      }
    }

    // Celulares gravam deitado e marcam a rotação; o player e a thumbnail já a aplicam.
    const rotation =
      video.side_data_list?.find((data) => data.rotation !== undefined)
        ?.rotation ?? 0;
    const isSideways = Math.abs(rotation) % 180 === 90;

    return {
      durationSeconds: duration,
      width: isSideways ? video.height : video.width,
      height: isSideways ? video.width : video.height,
      videoCodec: video.codec_name,
      audioCodec: audio?.codec_name ?? null,
      bitrate: this.toNumber(format.bit_rate),
      sizeBytes: this.toNumber(format.size),
    };
  }

  /** `null` se ausente, não numérico ou zero. */
  private toNumber(value: string | undefined): number | null {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : null;
  }

  /** O que falta no resultado pode ser culpa da rede, e não do arquivo. */
  private rejection(reason: string, stderr: string): Error {
    return TRANSPORT_ERROR_PATTERN.test(stderr)
      ? new Error(`Media read interrupted: ${this.detail(stderr)}`)
      : new InvalidMediaError(reason);
  }

  private toError(
    command: string,
    exitCode: number | null,
    stderr: string,
  ): Error {
    const isInvalid =
      INVALID_MEDIA_PATTERN.test(stderr) &&
      !TRANSPORT_ERROR_PATTERN.test(stderr);
    return isInvalid
      ? new InvalidMediaError(this.detail(stderr))
      : new Error(
          `${command} exited with code ${exitCode}: ${this.detail(stderr)}`,
        );
  }

  /** A URL presignada dá acesso ao arquivo, então não pode chegar a logs nem ao Redis. */
  private detail(stderr: string): string {
    return stderr
      .replace(/https?:\/\/\S+/g, '[url]')
      .replace(/X-Amz-\S+/gi, '[redacted]')
      .trim()
      .slice(0, MAX_ERROR_DETAIL_LENGTH);
  }

  private run(
    command: 'ffprobe' | 'ffmpeg',
    args: string[],
    timeout: number,
  ): Promise<CommandResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        // O processo lê arquivo de terceiros: não herda as credenciais do ambiente.
        env: { PATH: process.env.PATH },
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout,
        killSignal: 'SIGKILL',
      });
      const stdout: Buffer[] = [];
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < MAX_STDERR_LENGTH) stderr += chunk.toString();
      });
      // O erro original traz os argumentos, e com eles a URL.
      child.once('error', (error: NodeJS.ErrnoException) =>
        reject(new Error(`${command} could not be started: ${error.code}`)),
      );
      child.once('close', (exitCode, signal) => {
        if (signal) {
          reject(new Error(`${command} was terminated by ${signal}`));
          return;
        }
        resolve({ exitCode, stdout: Buffer.concat(stdout), stderr });
      });
    });
  }
}
