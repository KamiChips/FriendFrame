import { render } from '@testing-library/react-native';
import NotificationCard, {
    NotificationType,
} from '@/components/ui/notifications/notification-card';

const props = {
    id: 'n-1',
    name: 'FriendFrame',
    initials: 'F',
    time: 'Just now',
    unread: true,
    isDark: false,
};

describe('<NotificationCard /> de moderación', () => {
    test('muestra el aviso con su propio ícono en lugar de un perfil', async () => {
        const { getByText, getByTestId, queryByText } = await render(
            <NotificationCard
                {...props}
                notificationType={NotificationType.MODERATION}
                comment="You received a warning for breaking the community guidelines."
            />
        );
        expect(
            getByText(
                'You received a warning for breaking the community guidelines.'
            )
        ).toBeTruthy();
        expect(getByTestId('moderation-avatar')).toBeTruthy();
        expect(queryByText('F')).toBeNull();
    });

    test('reporte revisado también usa el ícono de moderación', async () => {
        const { getByTestId } = await render(
            <NotificationCard
                {...props}
                notificationType={NotificationType.REPORT_REVIEWED}
                comment="We reviewed your report."
            />
        );
        expect(getByTestId('moderation-avatar')).toBeTruthy();
    });

    test('las demás notificaciones siguen mostrando el perfil', async () => {
        const { queryByTestId } = await render(
            <NotificationCard
                {...props}
                name="May"
                initials="M"
                notificationType={NotificationType.FOLLOW}
            />
        );
        expect(queryByTestId('moderation-avatar')).toBeNull();
    });
});
