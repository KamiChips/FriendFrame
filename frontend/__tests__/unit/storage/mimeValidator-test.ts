import {
    detectMimeFromBuffer,
    validateMimeType,
} from '@/services/supabase/storage/mimeValidation';

// Crea un buffer de 16 bytes cuyo inicio son los bytes dados (el resto en 0).
function bufferOf(...bytes: number[]): ArrayBuffer {
    const arr = new Uint8Array(16);
    arr.set(bytes);
    return arr.buffer;
}

// Firmas reales de cada formato
const JPEG = bufferOf(0xff, 0xd8, 0xff, 0xe0);
const PNG = bufferOf(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const WEBP = bufferOf(
    0x52,
    0x49,
    0x46,
    0x46, // "RIFF"
    0x00,
    0x00,
    0x00,
    0x00, // tamaño (variable)
    0x57,
    0x45,
    0x42,
    0x50 // "WEBP"
);
const WAV = bufferOf(
    0x52,
    0x49,
    0x46,
    0x46, // "RIFF"
    0x00,
    0x00,
    0x00,
    0x00,
    0x57,
    0x41,
    0x56,
    0x45 // "WAVE"
);
const MP4 = bufferOf(
    0x00,
    0x00,
    0x00,
    0x18, // tamaño de la caja
    0x66,
    0x74,
    0x79,
    0x70, // "ftyp"
    0x69,
    0x73,
    0x6f,
    0x6d // brand "isom"
);
const MOV = bufferOf(
    0x00,
    0x00,
    0x00,
    0x14,
    0x66,
    0x74,
    0x79,
    0x70, // "ftyp"
    0x71,
    0x74,
    0x20,
    0x20 // brand "qt  "
);
const EXE = bufferOf(0x4d, 0x5a, 0x90, 0x00); // "MZ"
const ELF = bufferOf(0x7f, 0x45, 0x4c, 0x46);
const SHELL = bufferOf(0x23, 0x21, 0x2f, 0x62); // "#!/b"
const GIF = bufferOf(0x47, 0x49, 0x46, 0x38, 0x39, 0x61); // "GIF89a"

describe('detectMimeFromBuffer', () => {
    it.each([
        ['JPEG', JPEG, 'image/jpeg'],
        ['PNG', PNG, 'image/png'],
        ['WebP', WEBP, 'image/webp'],
        ['MP4', MP4, 'video/mp4'],
        ['MOV', MOV, 'video/quicktime'],
        ['Windows EXE', EXE, 'application/x-msdownload'],
        ['Linux ELF', ELF, 'application/x-executable'],
        ['shell script', SHELL, 'application/x-executable'],
    ])('detects %s', (_name, buffer, expected) => {
        expect(detectMimeFromBuffer(buffer)).toBe(expected);
    });

    it('does not confuse other RIFF files (WAV) with WebP', () => {
        expect(detectMimeFromBuffer(WAV)).toBeNull();
    });

    it('returns null for unknown formats', () => {
        expect(detectMimeFromBuffer(GIF)).toBeNull();
    });

    it('returns null for buffers that are too small', () => {
        expect(
            detectMimeFromBuffer(new Uint8Array([0xff, 0xd8, 0xff]).buffer)
        ).toBeNull();
        expect(detectMimeFromBuffer(new ArrayBuffer(0))).toBeNull();
    });
});

describe('validateMimeType', () => {
    describe('allows every valid type', () => {
        it.each([
            ['.jpg', JPEG],
            ['.jpeg', JPEG],
            ['.png', PNG],
            ['.webp', WEBP],
            ['.mp4', MP4],
            ['.mov', MOV],
        ])('%s', (ext, buffer) => {
            expect(validateMimeType(buffer, ext)).toEqual({ valid: true });
        });
    });

    it('normalizes the extension (no dot, uppercase, spaces)', () => {
        expect(validateMimeType(JPEG, 'jpg').valid).toBe(true);
        expect(validateMimeType(JPEG, '.JPG').valid).toBe(true);
        expect(validateMimeType(PNG, ' PNG ').valid).toBe(true);
    });

    describe('rejects executables', () => {
        it('rejects .exe even with a JPEG header', () => {
            expect(validateMimeType(JPEG, '.exe')).toEqual({
                valid: false,
                error: 'Executable files are not allowed.',
            });
        });

        it.each(['.exe', '.app', '.bat', '.sh', '.msi', '.apk', '.ipa', 'EXE'])(
            'rejects extension %s',
            (ext) => {
                const result = validateMimeType(JPEG, ext);
                expect(result.valid).toBe(false);
                expect(result.error).toBe('Executable files are not allowed.');
            }
        );

        it.each([
            ['Windows EXE', EXE],
            ['Linux ELF', ELF],
            ['shell script', SHELL],
        ])('rejects a %s renamed to .jpg', (_name, buffer) => {
            expect(validateMimeType(buffer, '.jpg')).toEqual({
                valid: false,
                error: 'Executable files are not allowed.',
            });
        });
    });

    describe('rejects formats that are not allowed', () => {
        it.each(['.gif', '.pdf', '.txt', '.heic', ''])('rejects %s', (ext) => {
            const result = validateMimeType(JPEG, ext);
            expect(result.valid).toBe(false);
            expect(result.error).toMatch(/Allowed: JPG, PNG, WebP, MP4, MOV/);
        });

        it('rejects content it does not recognize', () => {
            expect(validateMimeType(GIF, '.jpg')).toEqual({
                valid: false,
                error: 'Invalid file format.',
            });
        });
    });

    describe('rejects when extension and content do not match', () => {
        it.each([
            ['PNG as .jpg', PNG, '.jpg'],
            ['JPEG as .png', JPEG, '.png'],
            ['MP4 as .mov', MP4, '.mov'],
            ['MOV as .mp4', MOV, '.mp4'],
            ['video as image', MP4, '.jpg'],
            ['image as video', JPEG, '.mp4'],
        ])('%s', (_name, buffer, ext) => {
            expect(validateMimeType(buffer, ext)).toEqual({
                valid: false,
                error: 'Invalid file format: the content does not match the extension.',
            });
        });
    });
});
