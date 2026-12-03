import { TouchableOpacity, View, Text } from 'react-native';
import ProfileIcon from '../icons/profile-icon';
import { Ionicons } from '@expo/vector-icons';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import SimpleLineIcons from '@expo/vector-icons/SimpleLineIcons';
import Octicons from '@expo/vector-icons/Octicons';

export enum NotificationType {
    LIKE,
    COMMENT,
    POST,
    FOLLOW,
    MENTION,
    MODERATION,
    REPORT_REVIEWED,
}

const SYSTEM_NOTIFICATIONS = new Set([
    NotificationType.MODERATION,
    NotificationType.REPORT_REVIEWED,
]);

export interface NotificationCardProps {
    id: string;
    name: string;
    initials: string;
    time: string;
    unread: boolean;
    notificationType: NotificationType;
    isDark: boolean;
    comment?: string;
    profilePic?: string | null;
    onPress?: () => void;
}

const NotificationCard = ({
    name,
    initials,
    time,
    unread,
    notificationType,
    isDark,
    comment = '',
    profilePic = null,
    onPress,
}: NotificationCardProps) => {
    let message = <></>;
    let icon = <></>;

    switch (notificationType) {
        case NotificationType.LIKE:
            message = (
                <>
                    <Text className="font-spartan-bold">{name}</Text> liked your
                    post
                </>
            );
            icon = (
                <Ionicons
                    name="heart"
                    size={20}
                    color={isDark ? '#AA3E14' : '#FF9B42'}
                />
            );
            break;
        case NotificationType.COMMENT:
            message = (
                <>
                    <Text className="font-spartan-bold">{name}</Text> commented:
                    {`"${comment}"`}
                </>
            );
            icon = (
                <FontAwesome
                    name="comment-o"
                    size={20}
                    color={isDark ? '#115A67' : '#30C2D9'}
                />
            );
            break;
        case NotificationType.POST:
            message = (
                <>
                    <Text className="font-spartan-bold">{name}</Text> posted on
                    your profile
                </>
            );
            icon = (
                <FontAwesome
                    name="comment-o"
                    size={20}
                    color={isDark ? '#AA3E14' : '#FF9B42'}
                />
            );
            break;
        case NotificationType.FOLLOW:
            message = (
                <>
                    <Text className="font-spartan-bold">{name}</Text> started
                    following you
                </>
            );
            icon = (
                <SimpleLineIcons
                    name="user-follow"
                    size={20}
                    color={isDark ? '#115A67' : '#30C2D9'}
                />
            );
            break;
        case NotificationType.MENTION:
            message = (
                <>
                    <Text className="font-spartan-bold">{name}</Text> sent you a
                    {`message: "${comment}"`}
                </>
            );
            icon = (
                <Octicons
                    name="mention"
                    size={20}
                    color={isDark ? '#115A67' : '#30C2D9'}
                />
            );
            break;
        case NotificationType.MODERATION:
            message = <>{comment}</>;
            icon = (
                <Ionicons
                    name="shield-checkmark"
                    size={18}
                    color={isDark ? '#AA3E14' : '#FF9B42'}
                />
            );
            break;
        case NotificationType.REPORT_REVIEWED:
            message = <>{comment}</>;
            icon = (
                <Ionicons
                    name="flag"
                    size={18}
                    color={isDark ? '#115A67' : '#30C2D9'}
                />
            );
            break;
    }

    const isSystem = SYSTEM_NOTIFICATIONS.has(notificationType);

    return (
        <TouchableOpacity
            onPress={onPress}
            className={`flex-row items-center w-full ${
                unread
                    ? 'bg-[#30C2D9]/5 dark:bg-background-semidark/70'
                    : 'bg-background-light dark:bg-background-semidark'
            } px-4 py-5 border-y border-[#e6e6e6] dark:border-background-semidark`}
            activeOpacity={0.7}
            style={{
                shadowColor: '#000',
                shadowOffset: { width: 0, height: 1 },
                shadowOpacity: 0.06,
                shadowRadius: 6,
                elevation: 2,
            }}
        >
            <View className="mr-3 relative">
                {isSystem ? (
                    <View
                        testID="moderation-avatar"
                        className="w-12 h-12 rounded-full bg-background-dark items-center justify-center"
                    >
                        <Ionicons
                            name="shield-checkmark"
                            size={24}
                            color="#FAFAFA"
                        />
                    </View>
                ) : (
                    <ProfileIcon
                        initials={initials}
                        isDark={isDark}
                        profilePic={profilePic}
                    />
                )}

                {/* Icono */}
                <View className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full border-2 border-background-light dark:border-background-semidark bg-background-light dark:bg-background-dark items-center justify-center">
                    {icon}
                </View>
            </View>

            {/* Info */}
            <View className="flex-1">
                <Text className="text-base text-[#2C2C2C] dark:text-background-light font-spartan">
                    {message}
                </Text>
                <Text className="text-sm text-[#6B6B6B] font-spartan">
                    {time}
                </Text>
            </View>

            {unread && (
                <View className="justify-end w-3 h-3 ml-3 bg-primary-light rounded-full dark:bg-tertiary-dark"></View>
            )}
        </TouchableOpacity>
    );
};

export default NotificationCard;
