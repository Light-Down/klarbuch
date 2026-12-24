const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Text für HTML, auch in Attributen. */
export const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => entities[c]);
