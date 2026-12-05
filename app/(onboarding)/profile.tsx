import { useState } from 'react';
import { Pressable, Text, View, Linking, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as WebBrowser from 'expo-web-browser';
import { TextField } from '../../components/ui/TextField';
import { Button } from '../../components/ui/Button';
import { Check } from 'lucide-react-native';
import { useSessionStore } from '../../stores/session';
import { useProfile, useUpdateProfile } from '../../lib/queries/useProfile';
import {
  isAdult18,
  consentTimestamps,
  TERMS_URL,
  PRIVACY_URL,
  GUIDELINES_URL,
  TERMS_VERSION,
} from '../../lib/legal';
import { signOut } from '../../lib/auth';

const CITY_OPTIONS = ['Pune', 'Mumbai', 'Bengaluru'];

const LEGAL_LINKS = [
  { key: 'terms', label: 'Terms of Service', url: TERMS_URL },
  { key: 'privacy', label: 'Privacy Policy', url: PRIVACY_URL },
  { key: 'guidelines', label: 'Community Guidelines', url: GUIDELINES_URL },
] as const;

/**
 * Profile setup (P1, extended in PR 1.2 with the 18+ age gate).
 * Name + city, an 18+ UTC-safe birth_date, and explicit consent checkboxes
 * for Terms / Privacy / Community Guidelines are all required before
 * onboarded_at can be stamped.
 *
 * Consent persistence (PR 3.2): `consentTimestamps()` supplies one ISO instant
 * for `age_verified_at`, `terms_accepted_at`, `privacy_accepted_at` and
 * `content_guidelines_accepted_at` (0026 column) plus the accepted
 * `terms_version`, and `useUpdateProfile` writes all five in the same UPDATE —
 * typed against the generated schema, so no `as any` casts are involved.
 */
export default function OnboardingProfileScreen() {
  const insets = useSafeAreaInsets();
  const userId = useSessionStore((s) => s.session?.user.id);
  const { data: profile } = useProfile(userId);
  const updateProfile = useUpdateProfile(userId);

  const [draft, setDraft] = useState<{ name?: string; city?: string; birthDate?: string }>({});
  const name = draft.name ?? profile?.display_name ?? '';
  const city = draft.city ?? profile?.city ?? 'Pune';
  const birthDate = draft.birthDate ?? '';
  const setName = (value: string) => setDraft((d) => ({ ...d, name: value }));
  const setCity = (value: string) => setDraft((d) => ({ ...d, city: value }));
  const setBirthDate = (value: string) =>
    setDraft((d) => ({ ...d, birthDate: value.replace(/[^\d-]/g, '').slice(0, 10) }));

  const [nameError, setNameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  // Explicit-tap consent state (all three required; boxes start un-checked).
  const [consents, setConsents] = useState<Record<(typeof LEGAL_LINKS)[number]['key'], boolean>>({
    terms: false,
    privacy: false,
    guidelines: false,
  });
  const allConsented = consents.terms && consents.privacy && consents.guidelines;

  const openLegal = (url: string) => {
    WebBrowser.openBrowserAsync(url).catch(() => {
      // Web browsing unavailable — degrade to an OS-level link.
      Linking.openURL(url).catch(() => {});
    });
  };

  const onSubmit = () => {
    setFormError(null);
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setNameError('Please enter your name');
      return;
    }
    setNameError(null);

    if (!birthDate) {
      setFormError('Please enter your date of birth (YYYY-MM-DD).');
      return;
    }
    if (!isAdult18(birthDate)) {
      setFormError('RelationOS is for adults only — you must be at least 18 to continue.');
      return;
    }
    if (!allConsented) {
      setFormError('Please confirm the Terms, Privacy Policy and Community Guidelines.');
      return;
    }

    const consent = consentTimestamps();
    updateProfile.mutate(
      {
        displayName: trimmed,
        city,
        birthDate,
        consent,
        completeOnboarding: true,
      },
      {
        onError: (err) =>
          setFormError(err instanceof Error ? err.message : 'Could not save your profile.'),
      },
    );
  };

  return (
    <View
      className="flex-1 bg-bg px-lg"
      style={{ paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }}
    >
      <Text className="mb-xs font-display text-h1 text-text">Set up your profile</Text>
      <Text className="mb-lg font-sans text-body text-text-muted">
        This is how your partner will see you.
      </Text>

      <TextField
        label="Your name"
        placeholder="Kaushal"
        value={name}
        onChangeText={setName}
        autoCapitalize="words"
        error={nameError ?? undefined}
      />

      <View className="mt-base">
        <TextField
          label="Date of birth (18+)"
          placeholder="YYYY-MM-DD"
          value={birthDate}
          onChangeText={setBirthDate}
          keyboardType={Platform.OS === 'web' ? 'default' : 'numbers-and-punctuation'}
          maxLength={10}
        />
      </View>

      <Text className="mb-xs font-inter-medium text-label text-text-muted">Your city</Text>
      <View className="mb-lg flex-row flex-wrap gap-sm">
        {CITY_OPTIONS.map((c) => {
          const active = c === city;
          return (
            <Pressable
              key={c}
              onPress={() => setCity(c)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              className={[
                'min-h-[44px] justify-center rounded-pill border px-lg',
                active ? 'border-primary bg-primary-soft' : 'border-border bg-surface',
              ].join(' ')}
            >
              <Text
                className={`font-inter-medium text-label ${active ? 'text-primary' : 'text-text-muted'}`}
              >
                {c}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* 18+ consent — three explicit, tappable checkboxes */}
      <View className="mb-lg gap-sm">
        {LEGAL_LINKS.map((doc) => (
          <Pressable
            key={doc.key}
            onPress={() => setConsents((c) => ({ ...c, [doc.key]: !c[doc.key] }))}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: consents[doc.key] }}
            className="min-h-[40px] flex-row items-center gap-sm"
          >
            <View
              className={[
                'h-6 w-6 items-center justify-center rounded-md border',
                consents[doc.key] ? 'border-primary bg-primary' : 'border-border bg-surface',
              ].join(' ')}
            >
              {consents[doc.key] ? <Check size={14} color="#ffffff" /> : null}
            </View>
            <Text className="font-inter flex-1 text-caption text-text">
              I confirm I am 18+ and accept the{' '}
              <Text
                className="text-primary underline"
                onPress={(event) => {
                  event.stopPropagation();
                  openLegal(doc.url);
                }}
                accessibilityRole="link"
              >
                {doc.label}
              </Text>{' '}
              <Text className="text-text-subtle">(version {TERMS_VERSION})</Text>
            </Text>
          </Pressable>
        ))}
      </View>

      {formError ? (
        <Text className="mb-base font-sans text-caption text-pass" accessibilityRole="alert">
          {formError}
        </Text>
      ) : null}

      <View className="flex-1" />

      <Button
        label="Continue"
        onPress={onSubmit}
        loading={updateProfile.isPending}
        disabled={false}
      />
      <Button
        label="Sign out"
        variant="ghost"
        onPress={() =>
          signOut().catch(() => {
            /* best-effort; cache already cleared */
          })
        }
      />
    </View>
  );
}
