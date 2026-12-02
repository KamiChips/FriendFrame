import { Button } from '@/components/ui/common/button';
import { AccountSanction } from '@/services/api/client';
import { signOut } from '@/services/supabase/auth/auth.sign-in';
import { useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import '../../../global.css';

type Props = {
    sanction: AccountSanction;
};

export function formatReturnDate(date: Date): string {
    return date.toLocaleString('en-US', {
        dateStyle: 'long',
        timeStyle: 'short',
    });
}

function copyFor(sanction: AccountSanction) {
    if (sanction.status === 'banned') {
        return {
            title: 'Your account has been disabled',
            message:
                'This account was disabled for breaking the FriendFrame community guidelines. You can no longer use it.',
        };
    }
    return {
        title: 'Your account is suspended',
        message: sanction.until
            ? `You can use FriendFrame again on ${formatReturnDate(sanction.until)}.`
            : 'Your account is temporarily suspended. Please try again later.',
    };
}

export function AccountRestricted({ sanction }: Props) {
    const [signingOut, setSigningOut] = useState(false);
    const { title, message } = copyFor(sanction);

    const handleSignOut = async () => {
        setSigningOut(true);
        const { error } = await signOut();
        if (error) setSigningOut(false);
    };

    return (
        <SafeAreaView className="flex-1 bg-background-light dark:bg-background-semidark">
            <View
                accessibilityRole="alert"
                className="flex-1 items-center justify-center px-8"
            >
                <Text className="mb-3 text-center font-spartan-bold text-2xl text-background-dark dark:text-background-light">
                    {title}
                </Text>
                <Text className="mb-6 text-center font-spartan text-base text-background-dark/70 dark:text-background-light/70">
                    {message}
                </Text>
                <Button
                    testID="sign-out-button"
                    onPress={handleSignOut}
                    disabled={signingOut}
                >
                    {signingOut ? (
                        <ActivityIndicator color="#FFFFFF" />
                    ) : (
                        <Text className="text-base font-semibold text-white">
                            Sign out
                        </Text>
                    )}
                </Button>
            </View>
        </SafeAreaView>
    );
}
