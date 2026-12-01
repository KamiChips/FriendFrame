import { Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';

type GoogleSigninModule =
    typeof import('@react-native-google-signin/google-signin');

// El módulo nativo de Google no existe en Expo Go ni en web.
// Si lo importáramos arriba (import ... from), la app entera crashearía en
// Expo Go al iniciar. Por eso se carga con require() solo cuando hay
// un development build (o build de staging/production).
export const isGoogleSignInAvailable =
    Platform.OS !== 'web' &&
    Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;

let cachedModule: GoogleSigninModule | null | undefined;

export function getGoogleSignin(): GoogleSigninModule | null {
    if (!isGoogleSignInAvailable) return null;
    if (cachedModule === undefined) {
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            cachedModule = require('@react-native-google-signin/google-signin');
        } catch {
            cachedModule = null;
        }
    }
    return cachedModule ?? null;
}

// Se llama una sola vez al cargar la app (ver app/_layout.tsx).
// webClientId es el cliente WEB: hace que el idToken venga dirigido a Supabase.
// El cliente Android no va aquí; Google lo reconoce por paquete + SHA-1.
export function configureGoogleSignIn(): void {
    const google = getGoogleSignin();
    if (!google) return;

    const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
    if (!webClientId) {
        console.warn(
            '[GoogleSignIn] Falta EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID; Google Sign-In no funcionará.'
        );
        return;
    }

    google.GoogleSignin.configure({
        webClientId,
        iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
    });
}
