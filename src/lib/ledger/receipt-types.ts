/** Types a receipt may be stored and shown as; anything else (HTML, SVG, ...) is kept only as a download. */
export const RECEIPT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif'];
export const safeContentType = (type: string) => (RECEIPT_TYPES.includes(type.toLowerCase()) ? type.toLowerCase() : 'application/octet-stream');

