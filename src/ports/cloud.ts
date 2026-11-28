import type { CloudRecord, Operation, UploadResult } from '../domain/sync';
export interface CloudPort {
  pull(after: string, limit: number, signal: AbortSignal): Promise<CloudRecord[]>;
  push(operations: Operation[], signal: AbortSignal): Promise<UploadResult[]>;
}
export class CloudError extends Error {
  constructor(message: string, readonly kind: 'auth' | 'network' | 'schema' | 'validation' | 'timeout') { super(message); }
}
