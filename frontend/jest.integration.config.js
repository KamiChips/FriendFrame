require('dotenv').config({
    path: require('path').resolve(__dirname, '.env.test'),
});

module.exports = {
    displayName: 'integration',

    preset: 'jest-expo',

    testMatch: ['**/__tests__/integration/**/*-test.ts'],

    testEnvironment: 'node',

    testTimeout: 15000,

    setupFiles: ['<rootDir>/__tests__/integration/helpers/setup.ts'],

    moduleNameMapper: {
        '^@/(.*)$': '<rootDir>/$1',

        // Módulo nativo de Google: no existe en Node. El login con Google no
        // se prueba en integración (necesita un idToken real de Google).
        '^@react-native-google-signin/google-signin$':
            '<rootDir>/__mocks__/googleSigninMock.ts',

        '@react-native-async-storage/async-storage':
            '<rootDir>/node_modules/@react-native-async-storage/async-storage/jest/async-storage-mock',
    },

    collectCoverage: true,

    coverageProvider: 'v8',

    collectCoverageFrom: [
        'app/**/*.{ts,tsx}',
        'services/**/*.{ts,tsx}',
        'lib/**/*.{ts,tsx}',

        '!**/*.d.ts',
        '!**/__tests__/**',
        '!**/__mocks__/**',
    ],
};
