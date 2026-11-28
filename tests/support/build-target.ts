/** Refuse hosted, guest, stale or unrelated builds before browser account writes. */
export function assertLocalAccountBuild(value: unknown) {
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1 || !('cloudOrigin' in value) || value.cloudOrigin !== 'http://127.0.0.1:54331' || !('base' in value) || value.base !== '/') {
    throw new Error('Account tests require a fresh root-path build for the isolated local Supabase stack. Refusing to create test accounts against a hosted or unknown build.');
  }
}
