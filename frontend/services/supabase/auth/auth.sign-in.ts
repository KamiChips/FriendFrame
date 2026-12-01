import { Platform } from 'react-native';
import { supabase } from '@/lib/supabase/client';
import { getGoogleSignin } from '@/lib/google/google-signin';
import {
    SignInParams,
    AuthResult,
    AuthUser,
} from '@/services/supabase/auth/auth.types';
import { parseAuthError } from './auth.errors';
import { _removeCurrentDeviceToken } from './auth.notifications';
import {
    clearPendingVerificationEmail,
    fetchProfile,
    savePendingVerificationEmail,
    validateEmail,
} from './auth.helpers';

export async function signIn({
    email,
    password,
}: SignInParams): Promise<AuthResult<AuthUser>> {
    try {
        const cleanEmail = validateEmail(email);
        if (!password) throw new Error('Password is required.');

        const { data: authData, error: authError } =
            await supabase.auth.signInWithPassword({
                email: cleanEmail,
                password,
            });

        if (authError) {
            if (authError.message.includes('Email not confirmed')) {
                await savePendingVerificationEmail(cleanEmail);
                throw new EmailNotConfirmedError(cleanEmail);
            }
            throw authError;
        }
        if (!authData.user) throw new Error('No se pudo iniciar sesión.');

        const profile = await fetchProfile(authData.user.id);
        await clearPendingVerificationEmail();
        return { data: profile, error: null };
    } catch (err) {
        if (err instanceof EmailNotConfirmedError) throw err;
        return { data: null, error: parseAuthError(err) };
    }
}

// Flujo nativo: Google entrega un idToken a la app y la app se lo pasa a Supabase.
// Devuelve { data: null, error: null } si el usuario cerró la ventana de Google.
export async function signInWithGoogle(): Promise<AuthResult<AuthUser>> {
    const google = getGoogleSignin();
    if (!google) {
        return {
            data: null,
            error:
                Platform.OS === 'web'
                    ? 'Google sign in is not available on web yet.'
                    : 'Google sign in needs a development build (it does not work in Expo Go).',
        };
    }
    const { GoogleSignin, isCancelledResponse, isErrorWithCode, statusCodes } =
        google;

    try {
        await GoogleSignin.hasPlayServices({
            showPlayServicesUpdateDialog: true,
        });

        const response = await GoogleSignin.signIn();
        if (isCancelledResponse(response)) return { data: null, error: null };

        const idToken = response.data.idToken;
        if (!idToken) throw new Error('Google did not return an ID token.');

        const { data, error } = await supabase.auth.signInWithIdToken({
            provider: 'google',
            token: idToken,
        });
        if (error) throw error;
        if (!data.user) throw new Error('No se pudo iniciar sesión.');

        const profile = await fetchProfile(data.user.id);
        return { data: profile, error: null };
    } catch (err) {
        if (isErrorWithCode(err)) {
            if (err.code === statusCodes.IN_PROGRESS)
                return { data: null, error: null };
            if (err.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE)
                return {
                    data: null,
                    error: 'Google Play Services is not available on this device.',
                };
        }
        return { data: null, error: parseAuthError(err) };
    }
}

export async function signOut(): Promise<AuthResult> {
    try {
        const {
            data: { user },
        } = await supabase.auth.getUser();

        if (user) _removeCurrentDeviceToken(user.id).catch(() => {});

        // Sin esto, el siguiente login con Google entra con la misma cuenta
        // sin dejar elegir otra. Si no se usó Google, no pasa nada.
        getGoogleSignin()
            ?.GoogleSignin.signOut()
            .catch(() => {});

        const { error } = await supabase.auth.signOut();
        if (error) throw error;

        return { data: null, error: null };
    } catch (err) {
        return { data: null, error: parseAuthError(err) };
    }
}

//Este se usa para restaurar la sesion cuando se inicia la app
/* Ejemplo:
const{data, user} = await getCurrentUser()

if(user){
    hay sesion activa, navegar a home
} else{
    no hay sesion activa, navegar a login
}
*/
export async function getCurrentUser(): Promise<AuthResult<AuthUser>> {
    try {
        const {
            data: { user },
            error: authError,
        } = await supabase.auth.getUser();

        if (authError) {
            if (authError.message.includes('Auth session missing'))
                return { data: null, error: null };
            throw authError;
        }

        if (!user) return { data: null, error: null };

        const profile = await fetchProfile(user.id);
        return { data: profile, error: null };
    } catch (err) {
        return { data: null, error: parseAuthError(err) };
    }
}

export class EmailNotConfirmedError extends Error {
    constructor(public email: string) {
        super('Confirm your email before logging in');
        this.name = 'EmailNotConfirmedError';
    }
}
