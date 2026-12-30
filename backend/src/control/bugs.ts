export const BUG_KINDS = [
  'participant-broadcast-drop',
  'auth-bypass-close',
  'message-broadcast-drop',
  'telemetry-always-live',
  'duplicate-participant-rejoin',
] as const;

export type BugKind = (typeof BUG_KINDS)[number];

/**
 * In-memory, test-only registry for controlled application-level regressions.
 * Disabled by default; only one bug may be active at a time.
 */
export class BugRegistry {
  private activeBug: BugKind | null = null;

  constructor(readonly enabled: boolean) {}

  getActive(): BugKind | null {
    return this.enabled ? this.activeBug : null;
  }

  isActive(kind: BugKind): boolean {
    return this.enabled && this.activeBug === kind;
  }

  activate(kind: string): BugKind {
    if (!this.enabled) {
      throw new Error('bug injection is disabled');
    }
    if (!BUG_KINDS.includes(kind as BugKind)) {
      throw new Error(`unknown bug kind: ${kind}`);
    }
    this.activeBug = kind as BugKind;
    return this.activeBug;
  }

  clear(): void {
    this.activeBug = null;
  }
}
