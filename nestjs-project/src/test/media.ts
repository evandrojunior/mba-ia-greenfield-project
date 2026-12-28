import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Roda o FFmpeg real e devolve o arquivo gerado. */
export function generateMedia(extension: string, args: string[]): Buffer {
  const directory = mkdtempSync(join(tmpdir(), 'media-'));
  try {
    const file = join(directory, `media.${extension}`);
    execFileSync('ffmpeg', ['-v', 'error', ...args, file]);
    return readFileSync(file);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function videoInput(seconds: number, rate = 10): string[] {
  const source = `testsrc=size=320x240:rate=${rate}:duration=${seconds}`;
  return ['-f', 'lavfi', '-i', source];
}

export function audioInput(seconds: number): string[] {
  return ['-f', 'lavfi', '-i', `sine=duration=${seconds}`];
}

export const H264 = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p'];
export const AAC = ['-c:a', 'aac'];

export function generateMp4(seconds: number): Buffer {
  return generateMedia('mp4', [
    ...videoInput(seconds),
    ...audioInput(seconds),
    ...H264,
    ...AAC,
  ]);
}
