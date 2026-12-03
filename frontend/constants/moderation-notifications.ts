import { ModerationAction } from '../services/supabase/notifications/notification.types';

export const MODERATION_MESSAGES: Record<ModerationAction, string> = {
    hide_content:
        "Some of your content was hidden because it doesn't follow the community guidelines.",
    warn: 'You received a warning for breaking the community guidelines.',
    suspend:
        'Your account was suspended for breaking the community guidelines.',
    ban: 'Your account was disabled for breaking the community guidelines.',
};

export const REPORT_REVIEWED_MESSAGE =
    'We reviewed your report. Thanks for helping keep FriendFrame safe.';
