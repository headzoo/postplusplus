'use client';

import { thirdPartyWrapper } from '@gitroom/frontend/components/third-parties/third-party.wrapper';
import { useThirdParty } from '@gitroom/frontend/components/third-parties/third-party.media';
import { useThirdPartyFunction } from '@gitroom/frontend/components/third-parties/third-party.function';
import type {
  ThirdPartyComposerChange,
  ThirdPartyComposerChannel,
} from '@gitroom/frontend/components/third-parties/third-party.composer';
import { useLaunchStore } from '@gitroom/frontend/components/new-launch/store';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { findLinks, replaceLinks } from '@gitroom/helpers/utils/strip.links';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Button } from '@gitroom/react/form/button';
import { Input } from '@gitroom/react/form/input';
import { Select } from '@gitroom/react/form/select';
import { FormProvider, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { object, string } from 'zod';
import { FC, useCallback, useEffect, useState } from 'react';
import clsx from 'clsx';
import dayjs from 'dayjs';

interface Campaign {
  id: string;
  name: string;
  key: string;
  status: string;
}

interface NewCampaign {
  name: string;
  key: string;
  startsOn: string;
  endsOn: string;
  description: string;
}

// Asks Splat Labs Admin, and gives the answer or throws what to tell the user
type Call = (functionName: string, data: object) => Promise<any>;

const SITES = ['splatlabs.games', 'www.splatlabs.games'];

// A page on the site. A /go link is a campaign link already, so it is left alone.
const isSitePage = (link: string) => {
  try {
    const { hostname, pathname } = new URL(link);
    return (
      SITES.includes(hostname) &&
      pathname !== '/go' &&
      !pathname.startsWith('/go/')
    );
  } catch {
    return false;
  }
};

const toKey = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const useSplatLabs = (): Call => {
  const load = useThirdPartyFunction('EVERYTIME');

  return useCallback(
    async (functionName, data) => {
      const answer = await load(functionName, data);
      // What the backend sends when the admin said no
      if (answer?.statusCode) {
        throw new Error(
          answer.message || 'Splat Labs Admin could not do that, try again.'
        );
      }

      return answer;
    },
    [load]
  );
};

// The modal is drawn outside the composer, away from the third party
// context, so it is handed `call` and cannot use `useSplatLabs` itself.
const CreateCampaign: FC<{
  call: Call;
  created: (campaign: Campaign) => void;
  back: () => void;
}> = ({ call, created, back }) => {
  const t = useT();
  const toaster = useToaster();
  const [loading, setLoading] = useState(false);
  const form = useForm<NewCampaign>({
    defaultValues: {
      name: '',
      key: '',
      startsOn: dayjs().format('YYYY-MM-DD'),
      endsOn: '',
      description: '',
    },
    resolver: zodResolver(
      object({
        name: string().trim().min(1, 'Name is required'),
        key: string().trim().min(1, 'Key is required'),
        startsOn: string().min(1, 'Start date is required'),
        endsOn: string(),
        description: string(),
      })
    ),
  });

  // The key follows the name until the user writes their own
  const keyWritten = !!form.formState.dirtyFields.key;
  const nameChanged = useCallback(() => {
    if (!keyWritten) {
      form.setValue('key', toKey(form.getValues('name')));
    }
  }, [form, keyWritten]);

  const submit = useCallback(
    async (data: NewCampaign) => {
      setLoading(true);
      try {
        const { campaign } = await call('campaignCreate', data);
        created(campaign);
      } catch (err) {
        toaster.show((err as Error).message, 'warning');
        setLoading(false);
      }
    },
    [call, created]
  );

  return (
    <FormProvider {...form}>
      <form className="flex flex-col" onSubmit={form.handleSubmit(submit)}>
        <Input
          label={t('campaign_name', 'Name')}
          name="name"
          placeholder="Homeschool on X"
          maxLength={80}
          customUpdate={nameChanged}
        />
        <Input
          label={t('campaign_key', 'Key')}
          name="key"
          placeholder="homeschool-dec26"
          maxLength={60}
        />
        <div className="grid grid-cols-2 gap-[12px]">
          <Input
            label={t('campaign_start_date', 'Start date')}
            name="startsOn"
            type="date"
          />
          <Input
            label={t('campaign_end_date', 'End date (optional)')}
            name="endsOn"
            type="date"
          />
        </div>
        <Input
          label={t('campaign_description', 'Description (optional)')}
          name="description"
          maxLength={500}
        />
        <div className="text-[12px] text-newTableText pb-[16px]">
          {t(
            'campaign_create_note',
            'The campaign is launched at once, so its links count clicks.'
          )}
        </div>
        <div className="flex gap-[8px]">
          <Button loading={loading} type="submit">
            {t('campaign_create', 'Create campaign')}
          </Button>
          <Button secondary={true} type="button" onClick={back}>
            {t('back', 'Back')}
          </Button>
        </div>
      </form>
    </FormProvider>
  );
};

const CampaignModal: FC<{
  campaigns: Campaign[];
  links: string[];
  channels: number;
  call: Call;
  apply: (campaignId: string) => Promise<boolean>;
  close: () => void;
}> = (props) => {
  const { links, channels, call, apply, close } = props;
  const t = useT();
  const [campaigns, setCampaigns] = useState(props.campaigns);
  const [creating, setCreating] = useState(!props.campaigns.length);
  const [loading, setLoading] = useState(false);
  const form = useForm({
    defaultValues: {
      campaign: campaigns[0]?.id || '',
    },
  });

  // Escape closes this modal, not the composer behind it
  const setActivateExitButton = useLaunchStore((e) => e.setActivateExitButton);
  useEffect(() => {
    setActivateExitButton(false);
    return () => {
      setActivateExitButton(true);
    };
  }, []);

  const created = useCallback(
    (campaign: Campaign) => {
      setCampaigns((list) => [campaign, ...list]);
      form.setValue('campaign', campaign.id);
      setCreating(false);
    },
    [form]
  );

  const submit = useCallback(
    async (data: { campaign: string }) => {
      setLoading(true);
      if (await apply(data.campaign)) {
        close();
        return;
      }
      setLoading(false);
    },
    [apply, close]
  );

  return (
    <div className="flex flex-col gap-[16px] pt-[10px]">
      <div className="text-[14px]">
        {t(
          'campaign_links_description',
          'Each channel gets its own short link for:'
        )}
        <ul className="list-disc ps-[20px] pt-[6px] break-all">
          {links.map((link) => (
            <li key={link}>{link}</li>
          ))}
        </ul>
        <div className="pt-[6px] text-newTableText">
          {t('campaign_links_channels', 'Channels selected:')} {channels}
        </div>
      </div>
      {creating ? (
        <CreateCampaign
          call={call}
          created={created}
          back={() => (campaigns.length ? setCreating(false) : close())}
        />
      ) : (
        <FormProvider {...form}>
          <form
            className="flex flex-col gap-[16px]"
            onSubmit={form.handleSubmit(submit)}
          >
            <Select label={t('campaign', 'Campaign')} name="campaign">
              {campaigns.map((campaign) => (
                <option key={campaign.id} value={campaign.id}>
                  {campaign.name} ({campaign.key}) · {campaign.status}
                </option>
              ))}
            </Select>
            <div className="flex gap-[8px]">
              <Button loading={loading} type="submit">
                {t('campaign_add_links', 'Add links')}
              </Button>
              <Button
                secondary={true}
                type="button"
                onClick={() => setCreating(true)}
              >
                {t('campaign_create', 'Create campaign')}
              </Button>
            </div>
          </form>
        </FormProvider>
      )}
    </div>
  );
};

// "Campaign" in the composer toolbar: swaps the splatlabs.games links in the
// post for campaign short links, one for each channel. A channel that still
// follows the global text gets its own copy, because its link is its own.
const SplatLabsProviderComponent: FC = () => {
  const t = useT();
  const call = useSplatLabs();
  const modals = useModals();
  const toaster = useToaster();
  const thirdParty = useThirdParty();
  const [loading, setLoading] = useState(false);

  const openCampaign = useCallback(async () => {
    // In the composer toolbar `data` is the selected channels and `onChange`
    // takes their new text (see ThirdPartyComposer). A channel that removes
    // links from its posts has no use for one.
    const channels = (
      thirdParty.data as unknown as ThirdPartyComposerChannel[]
    ).filter((channel) => !channel.stripLinks);
    const change: (changed: ThirdPartyComposerChange) => void =
      thirdParty.onChange;
    if (!channels.length) {
      toaster.show(
        t('campaign_select_channel', 'Select a channel first'),
        'warning'
      );
      return;
    }

    const links = [
      ...new Set(
        channels.flatMap((channel) =>
          channel.value.flatMap((value) => findLinks(value.content))
        )
      ),
    ].filter(isSitePage);
    if (!links.length) {
      toaster.show(
        t(
          'campaign_no_links',
          'There are no splatlabs.games links in this post'
        ),
        'warning'
      );
      return;
    }

    const apply = async (campaignId: string) => {
      try {
        const { links: byChannel } = await call('campaignLinks', {
          campaignId,
          urls: links,
          channels: [...new Set(channels.map((p) => p.identifier))],
        });
        change(
          channels.map((channel) => ({
            id: channel.id,
            value: channel.value.map((value) => ({
              ...value,
              content: replaceLinks(
                value.content,
                byChannel[channel.identifier] || {}
              ),
            })),
          }))
        );
        toaster.show(
          t(
            'campaign_links_added',
            'Campaign links added, each channel now has its own text'
          ),
          'success'
        );
        return true;
      } catch (err) {
        toaster.show((err as Error).message, 'warning');
        return false;
      }
    };

    setLoading(true);
    try {
      const { campaigns } = await call('campaignPrepare', { urls: links });
      modals.openModal({
        title: t('campaign', 'Campaign'),
        size: '560px',
        maxSize: '95vw',
        children: (close) => (
          <CampaignModal
            campaigns={campaigns}
            links={links}
            channels={channels.length}
            call={call}
            apply={apply}
            close={close}
          />
        ),
      });
    } catch (err) {
      toaster.show((err as Error).message, 'warning');
    }
    setLoading(false);
  }, [call, modals, t, toaster, thirdParty]);

  return (
    <button
      type="button"
      data-tooltip-id="tooltip"
      data-tooltip-content={t(
        'campaign_tooltip',
        'Swap splatlabs.games links for campaign links'
      )}
      aria-label={t('campaign', 'Campaign')}
      onClick={openCampaign}
      disabled={loading}
      className={clsx(
        'select-none cursor-pointer rounded-[6px] h-[30px] px-[10px] bg-newColColor flex justify-center items-center text-[12px] font-[600]',
        loading && 'opacity-50'
      )}
    >
      {t('campaign', 'Campaign')}
    </button>
  );
};

thirdPartyWrapper('splatlabs', SplatLabsProviderComponent);
