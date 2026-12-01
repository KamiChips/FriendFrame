import {
    getCurrentUser,
    signIn,
    signInWithGoogle,
    signOut,
} from '@/services/supabase/auth/auth.sign-in';
import { mockAuth } from '@/__mocks__/supabaseMock';
import { fetchProfile } from '@/services/supabase/auth/auth.helpers';
import {
    GoogleSignin,
    statusCodes,
} from '@react-native-google-signin/google-signin';

jest.mock('@/services/supabase/auth/auth.session', () => ({
    supabase: require('@/__mocks__/supabaseMock').supabase,
}));

jest.mock('@/services/supabase/auth/auth.helpers', () => ({
    ...jest.requireActual('@/services/supabase/auth/auth.helpers'),
    fetchProfile: jest.fn(),
    validateEmail: jest.requireActual('@/services/supabase/auth/auth.helpers')
        .validateEmail,
    validateRedirectUrl: jest.requireActual(
        '@/services/supabase/auth/auth.helpers'
    ).validateRedirectUrl,
}));

jest.mock('@/services/supabase/auth/auth.notifications', () => ({
    _removeCurrentDeviceToken: jest.fn().mockResolvedValue(undefined),
}));

const mockFetchProfile = fetchProfile as jest.Mock;

const mockProfile = {
    user_id: 'uid-1',
    full_name: 'Rogelio Camacho',
    username: 'elnito7',
    email: 'nitomail@nito.com',
    profile_pic: null,
    created_at: '',
    updated_at: '',
};

beforeEach(() => jest.clearAllMocks());

// signIn
describe('singIn', () => {
    it('Successfully signs in', async () => {
        mockAuth.signInWithPassword.mockResolvedValue({
            data: { user: { id: 'uid-1' } },
            error: null,
        });
        mockFetchProfile.mockResolvedValue(mockProfile);

        const result = await signIn({
            email: 'nitomail@nito.com',
            password: 'quesueñocolega123',
        });
        expect(result).toEqual({ data: mockProfile, error: null });
    });

    it('throws error when password is empty', async () => {
        const result = await signIn({
            email: 'nitomail@nito.com',
            password: '',
        });
        expect(result.error).toBe('Password is required.');
    });

    it('throws error if the credentials are invalid', async () => {
        mockAuth.signInWithPassword.mockResolvedValue({
            data: { user: null },
            error: new Error('Invalid login credentials'),
        });

        const result = await signIn({
            email: 'nitomail@nito.com',
            password: 'noesestajajasequivoco',
        });
        expect(result.error).toBe('Invalid email or password.');
    });

    it('throws error when email is invalid', async () => {
        const result = await signIn({
            email: 'notanemail',
            password: 'abc123',
        });
        expect(result.error).toBeTruthy();
    });

    it('throws error when email is empty', async () => {
        const result = await signIn({ email: '', password: 'abc123' });
        expect(result.error).toBeTruthy();
    });

    it('throws error when user is null after signIn', async () => {
        mockAuth.signInWithPassword.mockResolvedValue({
            data: { user: null },
            error: null,
        });

        const result = await signIn({
            email: 'nitomail@nito.com',
            password: 'abc123',
        });
        expect(result.error).toBeTruthy();
    });
});

// signOut
describe('signOut', () => {
    it('logs out successfully', async () => {
        mockAuth.getUser.mockResolvedValue({ data: { user: null } });
        mockAuth.signOut.mockResolvedValue({ error: null });

        const result = await signOut();
        expect(result).toEqual({ data: null, error: null });
    });

    it('throws error if action fails', async () => {
        mockAuth.getUser.mockResolvedValue({ data: { user: null } });
        mockAuth.signOut.mockResolvedValue({
            error: new Error('NetworkError'),
        });

        const result = await signOut();
        expect(result.error).toBe('Network error. Check your connection.');
    });

    it('logs out successfully when user is active', async () => {
        mockAuth.getUser.mockResolvedValue({ data: { user: { id: 'uid-1' } } });
        mockAuth.signOut.mockResolvedValue({ error: null });

        const result = await signOut();
        expect(result).toEqual({ data: null, error: null });
    });

    it('also signs out of Google so the next login can pick an account', async () => {
        mockAuth.getUser.mockResolvedValue({ data: { user: { id: 'uid-1' } } });
        mockAuth.signOut.mockResolvedValue({ error: null });

        await signOut();
        expect(GoogleSignin.signOut).toHaveBeenCalled();
    });
});

// getCurrentUser
describe('getCurrentUser', () => {
    it('return null if there is no active session', async () => {
        mockAuth.getUser.mockResolvedValue({
            data: { user: null },
            error: { message: 'Auth session missing' },
        });

        const result = await getCurrentUser();
        expect(result).toEqual({ data: null, error: null });
    });

    it('returns profiel if there is an active session', async () => {
        mockAuth.getUser.mockResolvedValue({
            data: { user: { id: 'uid-1' } },
            error: null,
        });
        mockFetchProfile.mockResolvedValue(mockProfile);

        const result = await getCurrentUser();
        expect(result).toEqual({ data: mockProfile, error: null });
    });

    it('returns error on unexpected auth error', async () => {
        mockAuth.getUser.mockResolvedValue({
            data: { user: null },
            error: { message: 'Something went wrong' },
        });

        const result = await getCurrentUser();
        expect(result.error).toBeTruthy();
    });

    it('returns null when user is null and no error', async () => {
        mockAuth.getUser.mockResolvedValue({
            data: { user: null },
            error: null,
        });

        const result = await getCurrentUser();
        expect(result).toEqual({ data: null, error: null });
    });
});

// signInWithGoogle
describe('signInWithGoogle', () => {
    const mockGoogleSignIn = GoogleSignin.signIn as jest.Mock;
    const mockHasPlayServices = GoogleSignin.hasPlayServices as jest.Mock;

    beforeEach(() => mockHasPlayServices.mockResolvedValue(true));

    it('exchanges the Google idToken with Supabase and returns the profile', async () => {
        mockGoogleSignIn.mockResolvedValue({
            type: 'success',
            data: { idToken: 'google-id-token' },
        });
        mockAuth.signInWithIdToken.mockResolvedValue({
            data: { user: { id: 'uid-1' } },
            error: null,
        });
        mockFetchProfile.mockResolvedValue(mockProfile);

        const result = await signInWithGoogle();

        expect(mockAuth.signInWithIdToken).toHaveBeenCalledWith({
            provider: 'google',
            token: 'google-id-token',
        });
        expect(result).toEqual({ data: mockProfile, error: null });
    });

    it('returns no data and no error when the user cancels', async () => {
        mockGoogleSignIn.mockResolvedValue({ type: 'cancelled', data: null });

        const result = await signInWithGoogle();

        expect(result).toEqual({ data: null, error: null });
        expect(mockAuth.signInWithIdToken).not.toHaveBeenCalled();
    });

    it('returns error when Google returns no idToken', async () => {
        mockGoogleSignIn.mockResolvedValue({
            type: 'success',
            data: { idToken: null },
        });

        const result = await signInWithGoogle();

        expect(result.error).toBeTruthy();
        expect(mockAuth.signInWithIdToken).not.toHaveBeenCalled();
    });

    it('returns error when Supabase rejects the token', async () => {
        mockGoogleSignIn.mockResolvedValue({
            type: 'success',
            data: { idToken: 'google-id-token' },
        });
        mockAuth.signInWithIdToken.mockResolvedValue({
            data: { user: null },
            error: new Error('Unacceptable audience in id_token'),
        });

        const result = await signInWithGoogle();
        expect(result.error).toBeTruthy();
    });

    it('returns a clear error when Play Services is unavailable', async () => {
        mockHasPlayServices.mockRejectedValue({
            code: statusCodes.PLAY_SERVICES_NOT_AVAILABLE,
        });

        const result = await signInWithGoogle();
        expect(result.error).toBe(
            'Google Play Services is not available on this device.'
        );
    });

    it('ignores a sign in already in progress', async () => {
        mockGoogleSignIn.mockRejectedValue({ code: statusCodes.IN_PROGRESS });

        const result = await signInWithGoogle();
        expect(result).toEqual({ data: null, error: null });
    });
});
