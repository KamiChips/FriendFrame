import { useAuth } from '@/context/AuthContext';
import { useRouter, useSegments } from 'expo-router';
import { useEffect } from 'react';

export function RouteGuard() {
    const { user, loading, pendingVerificationEmail } = useAuth();
    const segments = useSegments() as string[];
    const router = useRouter();

    useEffect(() => {
        if (loading) return;

        const isAuthGroup = segments[0] === '(auth)';
        const isLoginScreen = segments[1] === 'login';
        const isEmailConfirmed = !!user?.email_confirmed_at;

        if (!user && pendingVerificationEmail && !isLoginScreen) {
            router.replace(
                `/(auth)/verify-email?email=${encodeURIComponent(
                    pendingVerificationEmail
                )}`
            );
        } else if (!user && !isAuthGroup) {
            router.replace('/(auth)/login');
        } else if (user && isEmailConfirmed && isAuthGroup) {
            router.replace('/(tabs)/Feed');
        }
    }, [user, loading, segments, pendingVerificationEmail]);

    return null;
}
