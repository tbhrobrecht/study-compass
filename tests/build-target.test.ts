import { describe, expect, it } from 'vitest';
import { assertLocalAccountBuild } from './support/build-target';

describe('account-browser target isolation', () => {
  it('accepts the isolated local build', () => {
    expect(() => assertLocalAccountBuild({ version: 1, cloudOrigin: 'http://127.0.0.1:54331', base: '/' })).not.toThrow();
  });
  it('rejects hosted, guest and missing target metadata', () => {
    for (const cloudOrigin of ['https://cbbrvizhqtdpyiweqswa.supabase.co', 'http://localhost:54331', null]) {
      expect(() => assertLocalAccountBuild({ version: 1, cloudOrigin, base: '/' })).toThrow('Refusing to create test accounts');
    }
    expect(() => assertLocalAccountBuild(undefined)).toThrow();
  });
  it('rejects an unrelated subpath or metadata version', () => {
    expect(() => assertLocalAccountBuild({ version: 1, cloudOrigin: 'http://127.0.0.1:54331', base: '/study-compass/' })).toThrow();
    expect(() => assertLocalAccountBuild({ version: 0, cloudOrigin: 'http://127.0.0.1:54331', base: '/' })).toThrow();
  });
});
