'use client';

import { FC, useEffect } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import { IntegrationContext } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { getProviderSettingsMeta } from '@gitroom/frontend/components/new-launch/providers/high.order.provider';
import { Providers } from '@gitroom/frontend/components/new-launch/providers/show.all.providers';

/** The settings a Pipeline keeps for one of its channels, with the composer's own fields. */
export const PipelineChannelSettings: FC<{
  integration: Integrations;
  settings: Record<string, any>;
  onChange: (integrationId: string, settings: Record<string, any>) => void;
}> = ({ integration, settings, onChange }) => {
  const form = useForm({ defaultValues: settings });
  const SettingsComponent = getProviderSettingsMeta(
    Providers.find((provider) => provider.identifier === integration.identifier)
      ?.component
  )?.SettingsComponent;

  useEffect(() => {
    const subscription = form.watch((values) =>
      onChange(integration.id, values)
    );
    return () => subscription.unsubscribe();
  }, [form, integration.id, onChange]);

  if (!SettingsComponent) {
    return null;
  }

  return (
    <IntegrationContext.Provider
      value={{ date: newDayjs(), integration, allIntegrations: [], value: [] }}
    >
      <FormProvider {...form}>
        <div className="flex flex-col gap-[8px]">
          <div className="text-[13px] opacity-70">
            Where posts from this Pipeline go in {integration.name}
          </div>
          <SettingsComponent />
        </div>
      </FormProvider>
    </IntegrationContext.Provider>
  );
};
