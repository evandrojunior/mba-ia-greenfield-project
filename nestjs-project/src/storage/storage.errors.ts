/** O multipart não existe mais: foi concluído, abortado ou descartado pelo storage. */
export class StorageUploadNotFoundError extends Error {
  constructor(options?: ErrorOptions) {
    super('Multipart upload not found', options);
    this.name = 'StorageUploadNotFoundError';
  }
}

/** O storage recusou a lista: parte inexistente, `etag` divergente ou parte menor que o mínimo. */
export class StorageInvalidPartsError extends Error {
  constructor(options?: ErrorOptions) {
    super('Storage rejected the list of parts', options);
    this.name = 'StorageInvalidPartsError';
  }
}
