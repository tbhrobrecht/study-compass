export interface Device {
  id(): string;
  now(): string;
  readText(file: File): Promise<string>;
  download(name: string, text: string, mime: string): Promise<void>;
  requestPersistence(): Promise<boolean>;
  persistenceStatus(): Promise<boolean>;
}
