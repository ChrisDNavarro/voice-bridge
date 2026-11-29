// One request at a time per session. A second ask while one is running is
// rejected with a "busy" error (no queue) - see bridge/README.md.

export class SessionLock {
  private running = false;

  get busy(): boolean {
    return this.running;
  }

  /**
   * Runs `task` if the session is free. Returns `{ started: false }` without
   * calling it when another task is still running.
   */
  async tryRun<T>(task: () => Promise<T>): Promise<{ started: false } | { started: true; value: T }> {
    if (this.running) return { started: false };
    this.running = true;
    try {
      return { started: true, value: await task() };
    } finally {
      this.running = false;
    }
  }
}
