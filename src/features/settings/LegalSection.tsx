import * as WebBrowser from 'expo-web-browser';

import { ListRow, Section } from '@/components/ui';
import { useT } from '@/i18n';
import { privacyPolicyUrl, supportUrl } from '@/lib/legal';

/**
 * Privacy policy and support rows.
 *
 * Apple Guideline 5.1.1 requires the privacy policy to be reachable from inside the app, not only from the listing.
 * Kept in its own component so the Settings screen stays focused on account and appearance.
 */
export function LegalSection() {
  const { t } = useT();
  return (
    <Section header={t('profile.legal')}>
      <ListRow
        icon="shield"
        title={t('profile.privacy')}
        chevron
        onPress={() => void WebBrowser.openBrowserAsync(privacyPolicyUrl)}
      />
      <ListRow
        icon="mail"
        title={t('profile.contact')}
        chevron
        onPress={() => void WebBrowser.openBrowserAsync(supportUrl)}
      />
    </Section>
  );
}
