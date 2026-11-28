export interface AccountUser { id: string; email: string; verified: boolean }
export interface AuthSnapshot {
  ready: boolean; user: AccountUser | null; recovery: boolean; error: string | null;
}
export interface AccessIdentity { userId: string; token: string }
export interface AuthPort {
  getSnapshot(): AuthSnapshot;
  subscribe(listener: () => void): () => void;
  start(): Promise<void>;
  signUp(email: string, password: string): Promise<{ confirmationRequired: boolean }>;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  requestReset(email: string): Promise<void>;
  resendVerification(email: string): Promise<void>;
  updatePassword(password: string, nonce?: string): Promise<void>;
  deleteAccount(password: string): Promise<void>;
  accessIdentity(): Promise<AccessIdentity>;
  dispose(): void;
}
export interface AuthTokenStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
