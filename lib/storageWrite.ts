let failed = false;

export function noteStorageWrite(ok: boolean): void {
  failed = !ok;
}

/** Returns true once after a localStorage write failed, then clears the flag. */
export function consumeStorageWriteError(): boolean {
  const value = failed;
  failed = false;
  return value;
}
