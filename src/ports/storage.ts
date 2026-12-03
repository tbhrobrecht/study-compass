import type { Attempt, Deck, Draft, Lecture, Library, Session, Settings, Subject } from '../domain/model';

import type { LearningEvent } from '../domain/learning-events';

export interface StudyStorage {
  subscribe?(listener: () => void): () => void;
  load(): Promise<Library>;
  saveSubject(value: Subject): Promise<void>;
  saveLecture(value: Lecture): Promise<void>;
  saveDeck(value: Deck): Promise<void>;
  importItems(deckId: string, rows: Draft[], makeId: () => string, now: string): Promise<number>;
  commitSession(session: Session, expectedRevision: number | null, attempts?: Attempt[], learningEvents?: LearningEvent[]): Promise<void>;
  recordLearning(event: LearningEvent): Promise<void>;
  bookmark(itemId: string, enabled: boolean, now: string): Promise<void>;
  preferences(settings: Settings): Promise<void>;
  restore(library: Library): Promise<void>;
}
