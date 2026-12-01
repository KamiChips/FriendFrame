// @react-native-google-signin/google-signin es un módulo nativo: en Jest no existe.
// Se mapea en jest.unit.config.js y jest.integration.config.js (moduleNameMapper).
// Los tests pueden cambiar las respuestas con mockResolvedValue / mockRejectedValue.
export const GoogleSignin = {
    configure: jest.fn(),
    hasPlayServices: jest.fn().mockResolvedValue(true),
    signIn: jest.fn(),
    signOut: jest.fn().mockResolvedValue(null),
};

export const statusCodes = {
    SIGN_IN_CANCELLED: 'SIGN_IN_CANCELLED',
    IN_PROGRESS: 'IN_PROGRESS',
    PLAY_SERVICES_NOT_AVAILABLE: 'PLAY_SERVICES_NOT_AVAILABLE',
    SIGN_IN_REQUIRED: 'SIGN_IN_REQUIRED',
};

export const isCancelledResponse = (r: { type: string }) =>
    r.type === 'cancelled';

export const isSuccessResponse = (r: { type: string }) => r.type === 'success';

export const isErrorWithCode = (e: unknown): e is { code: string } =>
    !!e && typeof e === 'object' && 'code' in e;
