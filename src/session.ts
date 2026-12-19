// Everything about the loaded file lives here, in memory only.
// Nothing is written to localStorage, sessionStorage, IndexedDB, cookies or the Cache API.

export const session = {
  /** blob: URLs created for the current file; revoked on clear. */
  objectUrls: new Set<string>(),
  /** Extra teardown steps (pdf.js documents, etc.). */
  cleanups: new Set<() => void>(),

  clear(): void {
    for (const url of this.objectUrls) URL.revokeObjectURL(url);
    this.objectUrls.clear();
    for (const fn of this.cleanups) {
      try { fn(); } catch { /* ignore */ }
    }
    this.cleanups.clear();
  },
};
