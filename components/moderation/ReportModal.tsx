import { useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Check, Flag, X } from 'lucide-react-native';
import { Button } from '../ui/Button';
import { useTheme } from '../../theme/useTheme';
import {
  REPORT_DETAILS_MAX,
  REPORT_REASON_LABELS,
  REPORT_REASONS,
  normalizeReportDetails,
  reportDraftError,
  type ReportReason,
} from '../../lib/queries/useModeration';

export interface ReportModalProps {
  visible: boolean;
  onClose: () => void;
  /**
   * Performs the report (or report + block). Rejecting shows the error inline
   * and keeps the sheet open so nothing typed is lost.
   */
  onSubmit: (reason: ReportReason, details: string) => Promise<void>;
  /** Sheet heading; defaults to "Report". */
  title?: string;
  /** One line under the heading explaining what gets reported. */
  subtitle?: string;
  /** Primary button label; defaults to "Submit report". */
  submitLabel?: string;
}

type Phase = 'editing' | 'submitting' | 'done';

/**
 * Reusable UGC report sheet (Apple 1.2 / Play UGC).
 *
 * Reason pills + optional free text, inline validation, and an explicit
 * success state. Every surface that shows user- or venue-generated content
 * (place detail, shared memory, partner profile) opens this same component.
 */
export function ReportModal({ visible, onClose, ...rest }: ReportModalProps) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      {/* The sheet body only exists while open, so its draft state is fresh on
          every open without a resetting effect. */}
      {visible ? <ReportSheet onClose={onClose} {...rest} /> : null}
    </Modal>
  );
}

/** The sheet itself: reason pills, free text, validation and the success panel. */
function ReportSheet({
  onClose,
  onSubmit,
  title = 'Report',
  subtitle = 'Tell us what is wrong. Reports are reviewed within 24 hours.',
  submitLabel = 'Submit report',
}: Omit<ReportModalProps, 'visible'>) {
  const insets = useSafeAreaInsets();
  const { tokens } = useTheme();

  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('editing');

  const remaining = REPORT_DETAILS_MAX - details.length;

  // Live hint only once the user has typed: an empty, untouched form should not
  // shout at someone who has not entered anything yet.
  const liveError = useMemo(() => {
    if (!details) return null;
    return reportDraftError(reason, details);
  }, [details, reason]);

  const submit = async () => {
    const draftError = reportDraftError(reason, details);
    if (draftError) {
      setError(draftError);
      return;
    }
    setError(null);
    setPhase('submitting');
    try {
      await onSubmit(reason as ReportReason, normalizeReportDetails(details) ?? '');
      setPhase('done');
    } catch (err) {
      setPhase('editing');
      setError(err instanceof Error ? err.message : 'Could not send the report. Try again.');
    }
  };

  return (
    <View className="flex-1 justify-end bg-black/60">
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={0}
      >
        <View
          className="rounded-t-3xl border-t border-border bg-surface px-base pt-base"
          style={{ paddingBottom: insets.bottom + 16 }}
        >
          {phase === 'done' ? (
            <View className="items-center py-lg">
              <View className="mb-sm h-12 w-12 items-center justify-center rounded-full bg-primary">
                <Check size={24} color="#FFFFFF" strokeWidth={3} />
              </View>
              <Text className="font-inter-bold text-h2 text-text">Thanks for the report</Text>
              <Text className="mb-base mt-xs text-center font-sans text-body text-text-muted">
                Our team reviews reports within 24 hours and acts on anything that breaks the
                community guidelines.
              </Text>
              <Button label="Done" onPress={onClose} />
            </View>
          ) : (
            <>
              <View className="mb-sm flex-row items-start justify-between">
                <View className="flex-1 flex-row items-center gap-sm">
                  <Flag size={20} color={tokens.primary} />
                  <Text className="flex-1 font-inter-bold text-h2 text-text">{title}</Text>
                </View>
                <Pressable
                  onPress={onClose}
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                  className="h-10 w-10 items-center justify-center rounded-full active:bg-surface-alt"
                >
                  <X size={20} color={tokens.textMuted} />
                </Pressable>
              </View>
              <Text className="mb-base font-sans text-caption text-text-muted">{subtitle}</Text>

              <Text className="mb-sm font-inter-medium text-label text-text">Reason</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8, paddingBottom: 12 }}
                accessibilityRole="radiogroup"
              >
                {REPORT_REASONS.map((option) => {
                  const active = option === reason;
                  return (
                    <Pressable
                      key={option}
                      onPress={() => {
                        setReason(option);
                        setError(null);
                      }}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: active }}
                      accessibilityLabel={REPORT_REASON_LABELS[option]}
                      className={[
                        'min-h-[40px] justify-center rounded-pill border px-base',
                        active ? 'border-primary bg-primary-soft' : 'border-border bg-surface',
                      ].join(' ')}
                    >
                      <Text
                        className={`font-inter-medium text-label ${
                          active ? 'text-primary' : 'text-text-muted'
                        }`}
                      >
                        {REPORT_REASON_LABELS[option]}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              <Text className="mb-xs font-inter-medium text-label text-text">
                Details <Text className="text-text-subtle">(optional)</Text>
              </Text>
              <TextInput
                value={details}
                onChangeText={(value) => {
                  setDetails(value.slice(0, REPORT_DETAILS_MAX));
                  setError(null);
                }}
                multiline
                numberOfLines={4}
                maxLength={REPORT_DETAILS_MAX}
                placeholder="What happened? Add anything that helps us review faster."
                placeholderTextColor={tokens.textSubtle}
                selectionColor={tokens.primary}
                accessibilityLabel="Report details"
                className="min-h-[96px] rounded-lg border border-border bg-surface-alt p-md font-sans text-body text-text"
                style={{ textAlignVertical: 'top' }}
              />
              <View className="mb-base mt-xs flex-row items-center justify-between">
                <Text
                  className={`font-sans text-caption ${remaining < 50 ? 'text-pass' : 'text-text-subtle'}`}
                >
                  {remaining} characters left
                </Text>
                {liveError && !error ? (
                  <Text className="font-sans text-caption text-pass">{liveError}</Text>
                ) : null}
              </View>

              {error ? (
                <Text className="mb-sm font-sans text-caption text-pass" accessibilityRole="alert">
                  {error}
                </Text>
              ) : null}

              <Button
                label={submitLabel}
                onPress={submit}
                loading={phase === 'submitting'}
                disabled={!reason}
              />
              <View className="mt-sm">
                <Button label="Cancel" variant="ghost" onPress={onClose} />
              </View>
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}
