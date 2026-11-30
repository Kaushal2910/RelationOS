import type { DataScope } from './dataScope';

/**
 * Stable cache-key suffix for a data scope: the couple id when paired, the user
 * id when solo, otherwise 'anonymous'.
 *
 * Calendar and memory query keys share this so the two features never disagree
 * about which cache bucket a scope belongs to.
 */
export function scopeKey(scope: DataScope): string {
  return scope.coupleId ?? scope.userId ?? 'anonymous';
}
