import {
    ApiError,
    apiRequest,
    onAccountSanction,
    sanctionFrom,
} from '@/services/api/client';
import { isAccountActive } from '@/services/api/account';

jest.mock('expo-constants', () => ({
    expoConfig: { extra: { apiUrl: 'https://api.test/' } },
}));

jest.mock('@/services/supabase/helpers/validation', () => ({
    getAccessToken: jest.fn().mockResolvedValue('token'),
}));

const respond = (status: number, body: unknown) =>
    jest
        .spyOn(global, 'fetch')
        .mockResolvedValue(
            new Response(JSON.stringify(body), { status }) as Response
        );

afterEach(() => {
    jest.restoreAllMocks();
});

describe('sanctionFrom', () => {
    test('suspendida con fecha', () => {
        expect(
            sanctionFrom(403, {
                error: 'ACCOUNT_SUSPENDED',
                until: '2030-01-15T18:00:00.000Z',
            })
        ).toEqual({
            status: 'suspended',
            until: new Date('2030-01-15T18:00:00.000Z'),
        });
    });

    test('baneada', () => {
        expect(sanctionFrom(403, { error: 'ACCOUNT_BANNED' })).toEqual({
            status: 'banned',
        });
    });

    test('fecha inválida o ajena a sanciones', () => {
        expect(
            sanctionFrom(403, { error: 'ACCOUNT_SUSPENDED', until: 'mañana' })
        ).toEqual({ status: 'suspended', until: null });
        expect(sanctionFrom(403, { error: 'FORBIDDEN' })).toBeNull();
        expect(sanctionFrom(401, { error: 'ACCOUNT_BANNED' })).toBeNull();
    });
});

describe('apiRequest', () => {
    test('un 403 de sanción avisa a los suscriptores y lanza ApiError', async () => {
        const listener = jest.fn();
        const unsubscribe = onAccountSanction(listener);
        respond(403, { error: 'ACCOUNT_BANNED' });

        await expect(apiRequest('/reports')).rejects.toMatchObject({
            code: 'ACCOUNT_BANNED',
            status: 403,
        });
        expect(listener).toHaveBeenCalledWith({ status: 'banned' });

        unsubscribe();
        respond(403, { error: 'ACCOUNT_BANNED' });
        await expect(apiRequest('/reports')).rejects.toBeInstanceOf(ApiError);
        expect(listener).toHaveBeenCalledTimes(1);
    });

    test('envía el token y usa la URL sin diagonal final', async () => {
        const fetchMock = respond(200, { status: 'active' });
        await apiRequest('/me/status');
        expect(fetchMock).toHaveBeenCalledWith(
            'https://api.test/me/status',
            expect.objectContaining({
                headers: expect.objectContaining({
                    Authorization: 'Bearer token',
                }),
            })
        );
    });
});

describe('isAccountActive', () => {
    test('200 → activa; 403 o sin red → no', async () => {
        respond(200, { status: 'active' });
        await expect(isAccountActive()).resolves.toBe(true);

        respond(403, { error: 'ACCOUNT_SUSPENDED', until: null });
        await expect(isAccountActive()).resolves.toBe(false);

        jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
        await expect(isAccountActive()).resolves.toBe(false);
    });
});
