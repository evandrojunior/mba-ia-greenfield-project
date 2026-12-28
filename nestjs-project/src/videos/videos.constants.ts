export const VIDEO_CONTENT_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
] as const;

/** 10 GiB. */
export const MAX_VIDEO_SIZE_BYTES = 10 * 2 ** 30;

/** 64 MiB por parte, exceto a última: 10 GiB cabem em 160 partes. */
export const UPLOAD_PART_SIZE_BYTES = 64 * 2 ** 20;

/** Limite do S3 para partes de um multipart. */
export const MAX_UPLOAD_PARTS = 10_000;
export const MAX_PARTS_PER_SIGN_REQUEST = 100;

export const PART_URL_EXPIRATION_SECONDS = 900;
export const MEDIA_URL_EXPIRATION_SECONDS = 3600;

export const UPLOAD_EXPIRATION_MS = 24 * 60 * 60 * 1000;
export const UPLOAD_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

/** Limite de espera pela fila dentro de uma requisição HTTP. */
export const ENQUEUE_TIMEOUT_MS = 5000;

export const VIDEO_QUEUES = {
  PROCESSING: 'video-processing',
  UPLOAD_CLEANUP: 'upload-cleanup',
} as const;

export const VIDEO_JOBS = {
  PROCESS: 'process',
  EXPIRE_UPLOADS: 'expire-uploads',
} as const;
