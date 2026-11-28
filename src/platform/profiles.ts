import type { AuthTokenStore } from '../ports/auth';

interface Registry { guest: string; claimed: Record<string, string> }
/** Synchronous, fail-closed scope selection; no study data or tokens live here. */
export class Profiles {
  constructor(private store: AuthTokenStore) {}
  private read(): Registry {
    const raw = this.store.getItem('studycompass.profiles');
    if (!raw) return { guest: 'studycompass', claimed: {} };
    const value = JSON.parse(raw) as Registry;
    if (typeof value.guest !== 'string' || !value.claimed || typeof value.claimed !== 'object') throw new Error('Local profile registry is invalid. Export a backup before repairing browser storage.');
    return value;
  }
  guest() { return this.read().guest; }
  account(id: string) { return `studycompass-account-${id}`; }
  sources(id: string) {
    const registry = this.read();
    return [...new Set([registry.guest, ...Object.entries(registry.claimed).filter(([, owner]) => owner === id).map(([name]) => name)])];
  }
  claim(name: string, owner: string) {
    const registry = this.read();
    if (registry.claimed[name] && registry.claimed[name] !== owner) throw new Error('This local library belongs to another account.');
    registry.claimed[name] = owner;
    if (registry.guest === name) registry.guest = `studycompass-guest-${crypto.randomUUID()}`;
    this.store.setItem('studycompass.profiles', JSON.stringify(registry));
  }
}
