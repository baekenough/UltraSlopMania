export const sanitizeText = (value, cap) => String(value ?? '').trim().slice(0, cap);
export const plainText = text => text.replaceAll('*', '').replaceAll('\n', ' ');
