import { useAuth } from '@/context/AuthContext';
import { isAccountActive } from '@/services/api/account';
import { AccountSanction, onAccountSanction } from '@/services/api/client';
import React, {
    createContext,
    useContext,
    useEffect,
    useRef,
    useState,
} from 'react';
import { AppState } from 'react-native';

interface AccountStatusContextValue {
    sanction: AccountSanction | null;
}

const AccountStatusContext = createContext<AccountStatusContextValue | null>(
    null
);

export function AccountStatusProvider({
    children,
}: {
    children: React.ReactNode;
}) {
    const { user } = useAuth();
    const userId = user?.user_id ?? null;
    const currentUser = useRef(userId);
    const [entry, setEntry] = useState<{
        userId: string | null;
        sanction: AccountSanction;
    } | null>(null);
    const sanction = entry && entry.userId === userId ? entry.sanction : null;

    useEffect(() => {
        currentUser.current = userId;
    }, [userId]);

    useEffect(
        () =>
            onAccountSanction((next) =>
                setEntry({ userId: currentUser.current, sanction: next })
            ),
        []
    );

    useEffect(() => {
        if (!userId) return;

        const verify = () =>
            isAccountActive().then((active) => {
                if (active) setEntry(null);
            });
        verify();
        const subscription = AppState.addEventListener('change', (state) => {
            if (state === 'active') verify();
        });
        return () => subscription.remove();
    }, [userId]);

    return (
        <AccountStatusContext.Provider value={{ sanction }}>
            {children}
        </AccountStatusContext.Provider>
    );
}

export function useAccountStatus(): AccountStatusContextValue {
    const ctx = useContext(AccountStatusContext);
    if (!ctx)
        throw new Error(
            'useAccountStatus debe usarse dentro de <AccountStatusProvider>'
        );
    return ctx;
}
