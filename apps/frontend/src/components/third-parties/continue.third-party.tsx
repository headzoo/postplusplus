'use client';

import { FC, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';

// Where a third party sends the user back after they signed in there
export const ContinueThirdParty: FC<{
  provider: string;
  searchParams: { state?: string; code?: string; error?: string };
}> = (props) => {
  const { provider, searchParams } = props;
  const { push } = useRouter();
  const t = useT();
  const fetch = useFetch();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      if (!searchParams.state || !searchParams.code) {
        setError(
          t(
            'third_party_sign_in_denied',
            'The sign in was not completed, nothing was connected.'
          )
        );
        return;
      }

      const response = await fetch(`/third-party/${provider}/oauth/connect`, {
        method: 'POST',
        body: JSON.stringify({
          state: searchParams.state,
          code: searchParams.code,
        }),
      });

      if (!response.ok) {
        setError(
          t(
            'third_party_sign_in_not_saved',
            'Could not connect the integration, please try again.'
          )
        );
        return;
      }

      push('/settings?tab=integrations');
    })();
  }, []);

  if (error) {
    return (
      <div className="flex flex-col gap-[12px] items-center justify-center py-[60px] text-[14px]">
        <div className="text-amber-300">{error}</div>
        <a href="/settings?tab=integrations" className="underline">
          {t('open_integration_settings', 'Open integration settings')}
        </a>
      </div>
    );
  }

  return (
    <div className="flex justify-center py-[60px]">
      <LoadingComponent />
    </div>
  );
};
