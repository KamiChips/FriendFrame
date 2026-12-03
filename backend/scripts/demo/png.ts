import { crc32, deflateSync } from 'node:zlib';

type Rgb = readonly [number, number, number];

const SIZE = 480;

const PALETTES: readonly (readonly [Rgb, Rgb])[] = [
    [
        [255, 154, 98],
        [137, 70, 160],
    ],
    [
        [94, 196, 214],
        [36, 72, 140],
    ],
    [
        [255, 214, 102],
        [229, 96, 76],
    ],
    [
        [140, 214, 150],
        [40, 110, 90],
    ],
    [
        [244, 162, 192],
        [96, 82, 170],
    ],
];

function chunk(type: string, data: Buffer) {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
}

const mix = (a: number, b: number, t: number) => Math.round(a + (b - a) * t);

export function demoImage(variant: number): Buffer {
    const [from, to] = PALETTES[variant % PALETTES.length]!;
    const rowLength = SIZE * 3 + 1;
    const pixels = Buffer.alloc(rowLength * SIZE);
    const center = SIZE * (0.35 + (variant % 3) * 0.15);

    for (let y = 0; y < SIZE; y++) {
        const row = y * rowLength;
        for (let x = 0; x < SIZE; x++) {
            const t = (x + y) / (2 * SIZE);
            const glow = Math.max(
                0,
                1 - Math.hypot(x - center, y - SIZE * 0.4) / (SIZE * 0.3)
            );
            const offset = row + 1 + x * 3;
            for (let channel = 0; channel < 3; channel++) {
                const base = mix(from[channel]!, to[channel]!, t);
                pixels[offset + channel] = mix(base, 255, glow * 0.6);
            }
        }
    }

    const header = Buffer.alloc(13);
    header.writeUInt32BE(SIZE, 0);
    header.writeUInt32BE(SIZE, 4);
    header[8] = 8;
    header[9] = 2;

    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', header),
        chunk('IDAT', deflateSync(pixels)),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}
