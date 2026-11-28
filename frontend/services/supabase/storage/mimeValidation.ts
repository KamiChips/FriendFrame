// Validación de archivos por "magic bytes" (firma binaria al inicio del archivo).

import { matches } from '../helpers/matches';

export const ALLOWED_TYPES = {
    image: ['image/jpeg', 'image/png', 'image/webp'],
    video: ['video/mp4', 'video/quicktime'],
} as const;

export const FORBIDDEN_EXTENSIONS = [
    '.exe',
    '.app',
    '.bat',
    '.sh',
    '.msi',
    '.apk',
    '.ipa',
];

export const FORBIDDEN_MIMES = [
    'application/x-executable',
    'application/x-msdownload',
];

// que mime types son validos para cada extension
export const EXTENSION_TO_MIMES: Record<string, string[]> = {
    jpg: ['image/jpeg'],
    jpeg: ['image/jpeg'],
    png: ['image/png'],
    webp: ['image/webp'],
    mp4: ['video/mp4'],
    mov: ['video/quicktime'],
};

export interface MimeValidationResult {
    valid: boolean;
    error?: string;
}

export function detectMimeFromBuffer(buffer: ArrayBuffer): string | null {
    const bytes = new Uint8Array(buffer.slice(0, 16));
    if (bytes.length < 12) return null;

    if (matches(bytes, 0, [0x4d, 0x5a])) return 'application/x-msdownload';

    if (matches(bytes, 0, [0x7f, 0x45, 0x4c, 0x46]))
        return 'application/x-executable';

    if (matches(bytes, 0, [0x23, 0x21])) return 'application/x-executable';

    if (matches(bytes, 0, [0xff, 0xd8, 0xff])) return 'image/jpeg';

    if (matches(bytes, 0, [0x89, 0x50, 0x4e, 0x47])) return 'image/png';

    if (
        matches(bytes, 0, [0x52, 0x49, 0x46, 0x46]) &&
        matches(bytes, 8, [0x57, 0x45, 0x42, 0x50])
    )
        return 'image/webp';

    if (matches(bytes, 4, [0x66, 0x74, 0x79, 0x70])) {
        const brand = String.fromCharCode(
            bytes[8],
            bytes[9],
            bytes[10],
            bytes[11]
        );
        if (brand === 'qt  ') return 'video/quicktime';
        return 'video/mp4';
    }

    return null;
}

export function validateMimeType(
    buffer: ArrayBuffer,
    extension: string
): MimeValidationResult {
    // Normalizar: ".JPG" / "JPG" / "jpg" -> "jpg"
    const ext = extension.trim().toLowerCase().replace(/^\./, '');

    if (FORBIDDEN_EXTENSIONS.includes(`.${ext}`))
        return { valid: false, error: 'Executable files are not allowed.' };

    const detected = detectMimeFromBuffer(buffer);

    // 4. Los bytes dicen que es ejecutable aunque la extensión parezca inocente
    if (detected && FORBIDDEN_MIMES.includes(detected))
        return { valid: false, error: 'Executable files are not allowed.' };

    const allowed = EXTENSION_TO_MIMES[ext];
    if (!allowed)
        return {
            valid: false,
            error: 'Invalid file format. Allowed: JPG, PNG, WebP, MP4, MOV.',
        };

    if (!detected) return { valid: false, error: 'Invalid file format.' };

    if (!allowed.includes(detected))
        return {
            valid: false,
            error: 'Invalid file format: the content does not match the extension.',
        };

    return { valid: true };
}
