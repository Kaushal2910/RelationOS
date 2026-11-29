import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { TextField } from '../../components/ui/TextField';
import { Button } from '../../components/ui/Button';
import { supabase } from '../../lib/supabase';
import { authErrorMessage } from '../../lib/auth';

const schema = z
  .object({
    password: z.string().min(8, 'Use at least 8 characters'),
    confirm: z.string().min(1, 'Confirm your password'),
  })
  .refine((v) => v.password === v.confirm, {
    message: "Passwords don't match",
    path: ['confirm'],
  });
type FormValues = z.infer<typeof schema>;

/** Extract access/refresh tokens from a Supabase recovery deep link. */
function parseRecoveryTokens(
  url: string | null,
): { access_token: string; refresh_token: string } | null {
  if (!url) return null;
  const hash = url.split('#')[1] ?? '';
  if (!hash.includes('type=recovery')) return null;
  const params = new Map(
    hash.split('&').map((pair) => {
      const idx = pair.indexOf('=');
      return idx === -1
        ? [pair, '']
        : [pair.slice(0, idx), decodeURIComponent(pair.slice(idx + 1))];
    }),
  );
  const access_token = params.get('access_token');
  const refresh_token = params.get('refresh_token');
  if (!access_token || !refresh_token) return null;
  return { access_token, refresh_token };
}

/**
 * Reset-password (V1). Reached from the password-reset email deep link
 * (relationos://reset-password#access_token=…&type=recovery). Exchanges the
 * recovery tokens for a session, then lets the user set a new password.
 */
export default function ResetPasswordScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const url = Linking.useURL();
  const [ready, setReady] = useState(false);
  const [checking, setChecking] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { password: '', confirm: '' },
  });

  // Consume the recovery tokens from the deep link and establish a session.
  useEffect(() => {
    let mounted = true;
    (async () => {
      const tokens = parseRecoveryTokens(url);
      if (tokens) {
        const { error } = await supabase.auth.setSession(tokens);
        if (error) {
          if (mounted) setFormError(authErrorMessage(error));
        }
      }
      const { data } = await supabase.auth.getSession();
      if (mounted) {
        setReady(!!data.session);
        setChecking(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [url]);

  const onSubmit = async (values: FormValues) => {
    setFormError(null);
    setSubmitting(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: values.password });
      if (error) throw error;
      setDone(true);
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
        {done ? (
          <View className="items-center">
            <Text className="mb-xs text-center font-display text-h1 text-text">
              Password updated
            </Text>
            <Text className="mb-lg text-center font-sans text-body text-text-muted">
              You can now sign in with your new password.
            </Text>
            <Button label="Go to Sign in" onPress={() => router.replace('/(auth)/sign-in')} />
          </View>
        ) : checking ? (
          <Text className="text-center font-sans text-body text-text-muted">
            Checking your link…
          </Text>
        ) : !ready ? (
          <View className="items-center">
            <Text className="mb-xs text-center font-display text-h1 text-text">Link not valid</Text>
            <Text className="mb-lg text-center font-sans text-body text-text-muted">
              Open the reset link from your email on this device to choose a new password.
            </Text>
            <Button label="Back to Sign in" onPress={() => router.replace('/(auth)/sign-in')} />
          </View>
        ) : (
          <>
            <Text className="mb-xs font-display text-h1 text-text">Choose a new password</Text>
            <Text className="mb-lg font-sans text-body text-text-muted">
              Pick a strong password you&apos;ll remember.
            </Text>

            <Controller
              control={control}
              name="password"
              render={({ field: { onChange, onBlur, value } }) => (
                <TextField
                  label="New password"
                  placeholder="At least 8 characters"
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  secureTextEntry
                  autoComplete="new-password"
                  error={errors.password?.message}
                />
              )}
            />
            <Controller
              control={control}
              name="confirm"
              render={({ field: { onChange, onBlur, value } }) => (
                <TextField
                  label="Confirm password"
                  placeholder="Repeat your password"
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  secureTextEntry
                  autoComplete="new-password"
                  error={errors.confirm?.message}
                />
              )}
            />

            {formError ? (
              <Text className="mb-base font-sans text-caption text-pass" accessibilityRole="alert">
                {formError}
              </Text>
            ) : null}

            <Button label="Update password" onPress={handleSubmit(onSubmit)} loading={submitting} />
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
