/** Sync and device ids are capability keys. Keep them short and free of path characters. */
export function validRecordId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 128 && !/[\s/?#\\]/.test(id);
}
