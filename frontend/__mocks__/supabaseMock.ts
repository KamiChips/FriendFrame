export const mockFrom = jest.fn();
export const mockStorageFrom = jest.fn();

export const mockAuth = {
    signUp: jest.fn(),
    signInWithPassword: jest.fn(),
    signInWithOAuth: jest.fn(),
    signInWithIdToken: jest.fn(),
    signOut: jest.fn(),
    getUser: jest.fn(),
    updateUser: jest.fn(),
    resetPasswordForEmail: jest.fn(),
    onAuthStateChange: jest.fn(),
};

export const mockRpc = jest.fn();

export const supabase = {
    auth: mockAuth,
    from: mockFrom,
    rpc: (...args: any[]) => mockRpc(...args),
    storage: {
        from: (...args: any[]) => mockStorageFrom(...args),
    },
};
