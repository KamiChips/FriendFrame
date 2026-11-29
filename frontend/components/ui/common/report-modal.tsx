import { useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    KeyboardAvoidingView,
    Modal,
    Platform,
    Pressable,
    Text,
    TextInput,
    View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useColorScheme } from 'nativewind';
import {
    ReportsApiError,
    type ReportReason,
    type ReportsErrorCode,
    type ReportTargetType,
} from '@/services/api/reports-types';
import { createReport } from '@/services/api/reports';

interface ReportModalProps {
    visible: boolean;
    targetId: string;
    targetType: ReportTargetType;
    onClose: () => void;
    onSuccess?: () => void;
}
type ReportFormProps = Omit<ReportModalProps, 'visible'>;

const GRADIENTS = {
    light: ['#30C2D9', '#FF9B42'],
    dark: ['#AA3E14', '#115A67'],
} as const;
const PLACEHOLDER = { light: '#18224099', dark: '#FAFAFA99' }; // background.dark / light at ~60%
const SPINNER = { light: '#182240', dark: '#FAFAFA' };

const TARGET_LABELS: Record<ReportTargetType, string> = {
    post: 'post',
    fragment: 'fragment',
    comment: 'comment',
    message: 'message',
    profile: 'profile',
};

const REASONS: { value: ReportReason; label: string }[] = [
    { value: 'spam', label: 'Spam' },
    { value: 'scam', label: 'Scam' },
    { value: 'false account', label: 'False account' },
    { value: 'bullying', label: 'Bullying' },
    { value: 'hate speech', label: 'Hate speech' },
    { value: 'explicit content', label: 'Explicit content' },
];

const ERROR_MESSAGES: Partial<Record<ReportsErrorCode, string>> = {
    ALREADY_REPORTED: "You've already reported this.",
    TOO_MANY_REPORTS: "You've sent too many reports. Please try again later.",
    ACCOUNT_SUSPENDED: "Your account can't submit reports right now.",
    CANNOT_REPORT_SELF: "You can't report your own content.",
    NOT_FOUND: 'This content is no longer available.',
    NETWORK_ERROR: 'No connection. Check your internet and try again.',
    VALIDATION_ERROR: "Something in your report isn't valid. Please check it.",
    UNAUTHORIZED: 'Your session expired. Please sign in again.',
};
const FALLBACK_ERROR = 'Something went wrong. Please try again.';

function ReportForm({
    targetId,
    targetType,
    onClose,
    onSuccess,
}: ReportFormProps) {
    const { colorScheme } = useColorScheme();
    const scheme = colorScheme === 'dark' ? 'dark' : 'light';

    const [reason, setReason] = useState<ReportReason | null>(null);
    const [details, setDetails] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [sent, setSent] = useState(false);

    const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    // clean timer
    useEffect(() => {
        return () => {
            if (closeTimer.current) clearTimeout(closeTimer.current);
        };
    }, []);

    const handleSubmit = async () => {
        if (!reason || isSubmitting) return;
        setIsSubmitting(true);
        setError(null);
        try {
            await createReport({
                target_id: targetId,
                target_type: targetType,
                reason,
                details: details.trim() || undefined,
            });
            setSent(true);
            onSuccess?.();
            closeTimer.current = setTimeout(onClose, 1500);
        } catch (e) {
            const code = e instanceof ReportsApiError ? e.code : undefined;
            setError((code && ERROR_MESSAGES[code]) ?? FALLBACK_ERROR);
            setIsSubmitting(false);
        }
    };

    const handleClose = () => {
        if (isSubmitting) return;
        onClose();
    };

    const canSubmit = reason !== null && !isSubmitting;

    return (
        <Modal transparent animationType="fade" onRequestClose={handleClose}>
            <KeyboardAvoidingView
                className="flex-1 justify-center bg-black/50 p-4"
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
                <View className="rounded-2xl bg-background-light p-4 dark:bg-background-semidark">
                    {sent ? (
                        <View
                            accessibilityRole="alert"
                            className="items-center py-8"
                        >
                            <Text className="mb-2 font-spartan-bold text-base text-background-dark dark:text-background-light">
                                Thanks for your report
                            </Text>
                            <Text className="text-center font-spartan text-xs text-background-dark/60 dark:text-background-light/60">
                                {"We'll review it as soon as possible."}
                            </Text>
                        </View>
                    ) : (
                        <>
                            {/* Header */}
                            <View className="flex-row items-center justify-between">
                                <Text className="font-spartan-bold text-base text-background-dark dark:text-background-light">
                                    Report {TARGET_LABELS[targetType]}
                                </Text>
                                <Pressable
                                    onPress={handleClose}
                                    hitSlop={12}
                                    accessibilityRole="button"
                                    accessibilityLabel="Close"
                                >
                                    <Text className="font-spartan text-2xl leading-6 text-background-dark dark:text-background-light">
                                        ×
                                    </Text>
                                </Pressable>
                            </View>
                            <Text className="mb-4 mt-1 font-spartan text-xs text-background-dark/60 dark:text-background-light/60">
                                Select a reason. Your report is confidential.
                            </Text>

                            {/* Reasons */}
                            <Text className="mb-2 font-spartan-bold text-xs text-background-dark dark:text-background-light">
                                Why are you reporting this?
                            </Text>
                            <View
                                accessibilityRole="radiogroup"
                                className="mb-4 gap-2"
                            >
                                {REASONS.map((option) => {
                                    const selected = reason === option.value;
                                    return (
                                        <Pressable
                                            key={option.value}
                                            onPress={() =>
                                                setReason(option.value)
                                            }
                                            accessibilityRole="radio"
                                            accessibilityState={{
                                                checked: selected,
                                            }}
                                            className={
                                                selected
                                                    ? 'flex-row items-center gap-2.5 rounded-xl border border-primary-light p-3 dark:border-primary-dark'
                                                    : 'flex-row items-center gap-2.5 rounded-xl border border-background-dark/15 p-3 dark:border-background-light/20'
                                            }
                                        >
                                            <View
                                                className={
                                                    selected
                                                        ? 'h-[18px] w-[18px] items-center justify-center rounded-full border-[1.5px] border-primary-light dark:border-primary-dark'
                                                        : 'h-[18px] w-[18px] items-center justify-center rounded-full border-[1.5px] border-background-dark/40 dark:border-background-light/40'
                                                }
                                            >
                                                {selected && (
                                                    <View className="h-2 w-2 rounded-full bg-primary-light dark:bg-primary-dark" />
                                                )}
                                            </View>
                                            <Text className="font-spartan text-[13px] text-background-dark dark:text-background-light">
                                                {option.label}
                                            </Text>
                                        </Pressable>
                                    );
                                })}
                            </View>

                            {/* Details */}
                            <Text className="mb-2 font-spartan-bold text-xs text-background-dark dark:text-background-light">
                                Additional details (optional)
                            </Text>
                            <TextInput
                                value={details}
                                onChangeText={setDetails}
                                placeholder="Tell us what happened..."
                                placeholderTextColor={PLACEHOLDER[scheme]}
                                multiline
                                maxLength={500}
                                textAlignVertical="top"
                                className="min-h-[90px] rounded-xl border border-background-dark/10 bg-background-gray p-3 font-spartan text-[13px] text-background-dark dark:border-background-light/20 dark:bg-background-dark dark:text-background-light"
                            />
                            <Text className="mb-3 self-end font-spartan text-xs text-background-dark/60 dark:text-background-light/60">
                                {details.length}/500
                            </Text>

                            {error && (
                                <Text
                                    accessibilityRole="alert"
                                    className="mb-3 font-spartan text-xs text-red-600 dark:text-red-400"
                                >
                                    {error}
                                </Text>
                            )}

                            {/* Submit */}
                            <Pressable
                                onPress={handleSubmit}
                                disabled={!canSubmit}
                                accessibilityRole="button"
                                accessibilityState={{ disabled: !canSubmit }}
                                className={
                                    canSubmit ? 'opacity-100' : 'opacity-50'
                                }
                            >
                                <View className="h-11 overflow-hidden rounded-xl">
                                    <LinearGradient
                                        colors={GRADIENTS[scheme]}
                                        start={{ x: 0, y: 0.5 }}
                                        end={{ x: 1, y: 0.5 }}
                                        style={{
                                            flex: 1,
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                        }}
                                    >
                                        {isSubmitting ? (
                                            <ActivityIndicator
                                                color={SPINNER[scheme]}
                                            />
                                        ) : (
                                            <Text className="font-spartan-bold text-[13px] text-background-dark dark:text-background-light">
                                                Submit report
                                            </Text>
                                        )}
                                    </LinearGradient>
                                </View>
                            </Pressable>
                        </>
                    )}
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
}

export function ReportModal({ visible, ...props }: ReportModalProps) {
    if (!visible) return null;
    return <ReportForm {...props} />;
}
