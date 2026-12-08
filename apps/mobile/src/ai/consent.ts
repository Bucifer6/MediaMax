/** The permission prompt for hosted AI services (see consentGate.ts), as a system alert: works on phones and TVs. */
import { Alert } from 'react-native';
import { t as tr } from '@/i18n';
import type { AiHostedRecipient } from '@/api/types';
import { aiConsentGate, recipientsText } from './consentGate';

export function askAiConsent(hosted: AiHostedRecipient[]): Promise<boolean | null> {
  return new Promise((resolve) => {
    Alert.alert(
      tr('app.aiConsent.title'),
      tr('app.aiConsent.message', { services: recipientsText(hosted) }),
      [
        { text: tr('app.aiConsent.dontAllow'), style: 'cancel', onPress: () => resolve(false) },
        { text: tr('app.aiConsent.allow'), onPress: () => resolve(true) },
      ],
      // Android: back or a tap outside closes it without an answer; it is asked again next time.
      { cancelable: true, onDismiss: () => resolve(null) },
    );
  });
}

/** A fresh gate for each signed-in session (state/session.tsx). */
export const newAiConsentGate = () => aiConsentGate(askAiConsent);
