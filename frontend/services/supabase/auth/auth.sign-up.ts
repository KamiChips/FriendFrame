import { supabase } from '@/lib/supabase/client';
import { SignUpParams, AuthResult, AuthUser } from './auth.types';
import { parseAuthError } from './auth.errors';
import {
    validateEmail,
    validateFullName,
    validatePassword,
    validateUsername,
    waitForProfile,
    resendVerificationEmail,
    savePendingVerificationEmail,
} from './auth.helpers';
import safeLogger from '@/lib/logger/safeLogger';
import { signupAttempts } from '@/services/ratelimit/rateLimiter';
import { redirectTo } from '@/constants/auth';

export const SIGNUP_RATE_LIMIT_MESSAGE =
    'Demasiados registros. Intenta más tarde';

export async function signUp({
    email,
    password,
    full_name,
    username,
    ip,
}: SignUpParams & { ip?: string }): Promise<AuthResult<AuthUser>> {
    try {
        safeLogger.debug('[SIGNUP] Iniciando');
        const cleanEmail = validateEmail(email);
        const cleanUsername = validateUsername(username);
        const cleanName = validateFullName(full_name);
        validatePassword(password);

        // Rate limit por IP ANTES de tocar la base de datos
        if (ip) {
            const rateLimit = await signupAttempts(ip);
            if (!rateLimit.success) {
                return { data: null, error: SIGNUP_RATE_LIMIT_MESSAGE };
            }
        }

        // Verificar username disponible antes de crear la cuenta
        safeLogger.debug('[SIGNUP] Validaciones OK');
        const { data: existing, error: existingError } = await supabase
            .from('users')
            .select('user_id')
            .eq('username', cleanUsername)
            .maybeSingle();

        safeLogger.debug('[SIGNUP] Resultado búsqueda username:', {
            existing,
            existingError,
        });

        if (existing)
            return {
                data: null,
                error: 'That username is already taken.',
            };

        console.log(
            'crypto:',
            typeof crypto,
            typeof crypto?.getRandomValues,
            typeof crypto?.subtle
        );
        console.log('redirectTo:', redirectTo);

        safeLogger.debug('[SIGNUP] Llamando supabase.auth.signUp');
        const { data: authData, error: authError } = await supabase.auth.signUp(
            {
                email: cleanEmail,
                password,
                options: {
                    data: {
                        full_name: cleanName,
                        username: cleanUsername,
                    },
                    emailRedirectTo: redirectTo,
                },
            }
        );

        safeLogger.debug('[SIGNUP] Respuesta auth:', {
            authData,
            authError,
        });

        if (authError) throw authError;
        if (!authData.user) throw new Error('Could not create user.');

        const profile = await waitForProfile(authData.user.id);

        if (!authData.user.confirmation_sent_at) {
            try {
                await resendVerificationEmail(authData.user.email);
            } catch (resendError) {
                console.error(
                    'Failed to resend verification email after signup',
                    resendError
                );
            }
        }
        await savePendingVerificationEmail(cleanEmail);

        return { data: profile, error: null };
    } catch (err) {
        console.error('[SIGNUP] real error:', err, (err as Error)?.stack);
        console.log('[SIGNUP] message:', (err as Error)?.message);
        console.log('[SIGNUP] stack:', (err as Error)?.stack);
        return { data: null, error: parseAuthError(err) };
    }
}
