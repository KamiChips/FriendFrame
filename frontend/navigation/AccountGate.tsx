import { AccountRestricted } from '@/components/ui/common/account-restricted';
import { useAccountStatus } from '@/context/AccountStatusContext';
import { useAuth } from '@/context/AuthContext';
import React from 'react';

export function AccountGate({ children }: { children: React.ReactNode }) {
    const { user } = useAuth();
    const { sanction } = useAccountStatus();

    if (user && sanction) return <AccountRestricted sanction={sanction} />;
    return <>{children}</>;
}
