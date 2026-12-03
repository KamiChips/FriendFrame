import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import {
    AccountRestricted,
    formatReturnDate,
} from '@/components/ui/common/account-restricted';
import { AccountStatusProvider } from '@/context/AccountStatusContext';
import { AccountGate } from '@/navigation/AccountGate';
import { isAccountActive } from '@/services/api/account';
import { signOut } from '@/services/supabase/auth/auth.sign-in';

let mockUser: { user_id: string } | null = { user_id: 'u-1' };
let mockSanctionListener: ((sanction: unknown) => void) | null = null;

jest.mock('@/context/AuthContext', () => ({
    useAuth: () => ({ user: mockUser }),
}));

jest.mock('@/services/api/account', () => ({
    isAccountActive: jest.fn(),
}));

jest.mock('@/services/api/client', () => ({
    onAccountSanction: (listener: (sanction: unknown) => void) => {
        mockSanctionListener = listener;
        return () => {
            mockSanctionListener = null;
        };
    },
}));

jest.mock('@/services/supabase/auth/auth.sign-in', () => ({
    signOut: jest.fn().mockResolvedValue({ data: null, error: null }),
}));

const UNTIL = new Date('2030-01-15T18:00:00.000Z');

const renderApp = () =>
    render(
        <AccountStatusProvider>
            <AccountGate>
                <Text>Feed</Text>
            </AccountGate>
        </AccountStatusProvider>
    );

beforeEach(() => {
    jest.clearAllMocks();
    mockUser = { user_id: 'u-1' };
    (isAccountActive as jest.Mock).mockResolvedValue(false);
});

describe('<AccountRestricted />', () => {
    test('suspendido: muestra la fecha en que podrá volver', async () => {
        const { getByText } = await render(
            <AccountRestricted
                sanction={{ status: 'suspended', until: UNTIL }}
            />
        );
        expect(getByText('Your account is suspended')).toBeTruthy();
        expect(
            getByText(
                `You can use FriendFrame again on ${formatReturnDate(UNTIL)}.`
            )
        ).toBeTruthy();
    });

    test('baneado: cuenta deshabilitada', async () => {
        const { getByText } = await render(
            <AccountRestricted sanction={{ status: 'banned' }} />
        );
        expect(getByText('Your account has been disabled')).toBeTruthy();
    });

    test('Sign out cierra la sesión', async () => {
        const { getByTestId } = await render(
            <AccountRestricted sanction={{ status: 'banned' }} />
        );
        fireEvent.press(getByTestId('sign-out-button'));
        await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    });
});

describe('<AccountGate />', () => {
    test('una respuesta de sanción reemplaza toda la app por la pantalla', async () => {
        const { getByText, queryByText } = await renderApp();
        expect(getByText('Feed')).toBeTruthy();

        await act(async () => {
            mockSanctionListener?.({ status: 'banned' });
        });

        expect(getByText('Your account has been disabled')).toBeTruthy();
        expect(queryByText('Feed')).toBeNull();
    });

    test('al reabrir con la cuenta restaurada vuelve el acceso normal', async () => {
        (isAccountActive as jest.Mock).mockResolvedValue(true);
        const { getByText } = await renderApp();
        await waitFor(() => expect(isAccountActive).toHaveBeenCalledTimes(1));
        expect(getByText('Feed')).toBeTruthy();
    });

    test('sin sesión no se muestra la pantalla aunque llegue una sanción', async () => {
        mockUser = null;
        const { getByText } = await renderApp();
        await act(async () => {
            mockSanctionListener?.({ status: 'banned' });
        });
        expect(getByText('Feed')).toBeTruthy();
        expect(isAccountActive).not.toHaveBeenCalled();
    });
});
