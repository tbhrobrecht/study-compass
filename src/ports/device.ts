export interface StudySheet { name: string; csv: string }

export interface Device {
  id(): string;
  now(): string;
  readText(file: File): Promise<string>;
  readStudyFile(file: File): Promise<StudySheet[]>;
  download(name: string, text: string, mime: string): Promise<void>;
  downloadExample(kind: 'vocabulary' | 'languages' | 'questions'): Promise<void>;
  requestPersistence(): Promise<boolean>;
  persistenceStatus(): Promise<boolean>;
}
