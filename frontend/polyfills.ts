import * as Crypto from 'expo-crypto';

const g = globalThis as any;

g.crypto ??= {};
g.crypto.getRandomValues ??= Crypto.getRandomValues;
g.crypto.randomUUID ??= Crypto.randomUUID;

if (!g.crypto.subtle?.digest) {
    g.crypto.subtle = {
        ...(g.crypto.subtle ?? {}),
        digest: async (
            algorithm: string,
            data: ArrayBuffer | ArrayBufferView
        ) => {
            if (algorithm !== 'SHA-256')
                throw new Error(`Unsupported algorithm: ${algorithm}`);
            return Crypto.digest(
                Crypto.CryptoDigestAlgorithm.SHA256,
                data as BufferSource
            );
        },
    };
}
