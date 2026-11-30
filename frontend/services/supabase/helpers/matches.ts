function matches(
    bytes: Uint8Array,
    offset: number,
    signature: number[]
): boolean {
    if (offset < 0 || bytes.length < offset + signature.length) {
        return false;
    }

    for (let i = 0; i < signature.length; i++) {
        if (bytes[offset + i] !== signature[i]) {
            return false;
        }
    }

    return true;
}

export { matches };
