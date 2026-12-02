import {
    MODERATION_MESSAGES,
    REPORT_REVIEWED_MESSAGE,
} from '@/constants/moderation-notifications';
import { NOTIFICATION_SELECT } from '@/services/supabase/notifications/notification.helpers';
import { getNotificationText } from '@/services/supabase/notifications/notification.queries';
import {
    AppNotification,
    VALID_TYPES,
} from '@/services/supabase/notifications/notification.types';

const base: AppNotification = {
    notification_id: 'n-1',
    user_id: 'u-1',
    type: 'moderation',
    is_read: false,
    created_at: '2026-12-02T00:00:00Z',
    actor: null,
    moderation_action: 'hide_content',
    post: null,
    fragment: null,
    message: null,
};

describe('notificaciones de moderación', () => {
    it('el autor ve qué pasó con su cuenta o contenido', () => {
        for (const action of [
            'hide_content',
            'warn',
            'suspend',
            'ban',
        ] as const) {
            const { title, body } = getNotificationText({
                ...base,
                moderation_action: action,
            });
            expect(title).toBe('Account notice');
            expect(body).toBe(MODERATION_MESSAGES[action]);
        }
    });

    it('el que reportó solo sabe que se revisó, sin la sanción', () => {
        const { title, body } = getNotificationText({
            ...base,
            type: 'report_reviewed',
            moderation_action: null,
        });
        expect(title).toBe('Report reviewed');
        expect(body).toBe(REPORT_REVIEWED_MESSAGE);
        expect(body).not.toMatch(/hidden|warn|suspend|disabled|ban/i);
    });

    it('ningún texto menciona a quién reportó ni a quién moderó', () => {
        const texts = [
            ...Object.values(MODERATION_MESSAGES),
            REPORT_REVIEWED_MESSAGE,
        ];
        for (const text of texts) {
            expect(text).not.toMatch(/reported by|moderator|someone/i);
        }
    });

    it('los tipos nuevos son válidos y se piden en el select', () => {
        expect(VALID_TYPES.has('moderation')).toBe(true);
        expect(VALID_TYPES.has('report_reviewed')).toBe(true);
        expect(NOTIFICATION_SELECT).toContain('moderation_action');
    });
});
