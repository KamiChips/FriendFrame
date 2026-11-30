import * as Crypto from 'expo-crypto';

const g = globalThis as any;

if (!g.crypto) {
    g.crypto = {};
}
g.crypto.getRandomValues ??= Crypto.getRandomValues;
g.crypto.randomUUID ??= Crypto.randomUUID;
g.crypto.subtle ??= {};
