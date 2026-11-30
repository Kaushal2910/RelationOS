import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import * as Linking from 'expo-linking';
import { TextField } from '../../components/ui/TextField';
import { Button } from '../../components/ui/Button';
import { sendPasswordResetEmail, authErrorMessage } from '../../lib/auth';

const schema = z.object({
  email: z.string().trim().min(1, 'Email is required').email('Enter a valid email'),
});
type FormValues = z.infer<typeof schema>;

/**
 * Forgot-password (V1): sends a password-reset email. The email's link opens
 * the reset-password screen (deep link) where the user picks a new password.
 */
export default function ForgotPasswordScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: '' },
  });

  const onSubmit = async (values: FormValues) => {
    setFormError(null);
    setSubmitting(true);
    try {
      // Deep link straight back into the app's reset screen when the email
      // link is opened on this device (scheme: relationos).
      await sendPasswordResetEmail(values.email, Linking.createURL('/reset-password'));
      setSentTo(values.email);
    } catch (err) {
      setFormError(authErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-bg"
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: 'center',
          padding: 24,
          paddingTop: insets.top + 24,
        }}
        keyboardShouldPersistTaps="handled"
      >
        {sentTo ? (
          <View className="items-center">
            <Text className="mb-xs text-center font-display text-h1 text-text">
              Check your inbox
            </Text>
            <Text className="mb-lg text-center font-sans text-body text-text-muted">
              We sent a reset link to {sentTo}. Open it to choose a new password.
            </Text>
            <Button label="Back to Sign in" onPress={() => router.replace('/(auth)/sign-in')} />
          </View>
        ) : (
          <>
            <Text className="mb-xs font-display text-h1 text-text">Forgot password?</Text>
            <Text className="mb-lg font-sans text-body text-text-muted">
              Enter your email and we&apos;ll send you a link to reset your password.
            </Text>

            <Controller
              control={control}
              name="email"
              render={({ field: { onChange, onBlur, value } }) => (
                <TextField
                  label="Email"
                  placeholder="you@email.com"
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  autoComplete="email"
                  error={errors.email?.message}
                />
              )}
            />

            {formError ? (
              <Text className="mb-base font-sans text-caption text-pass" accessibilityRole="alert">
                {formError}
              </Text>
            ) : null}

            <Button label="Send reset link" onPress={handleSubmit(onSubmit)} loading={submitting} />

            <View className="mt-lg flex-row justify-center">
              <Text className="font-sans text-body text-text-muted">Remembered it? </Text>
              <Text
                className="font-inter-semibold text-body text-primary"
                onPress={() => router.replace('/(auth)/sign-in')}
              >
                Back to sign in
              </Text>
            </View>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
