/**
 * @jest-environment ./jest.jsdom.environment.js
 */

import React, { createRef } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { SWRConfig } from 'swr';
import { useLaunchStore } from '@gitroom/frontend/components/new-launch/store';
import { ThirdPartyComposer } from './third-party.composer';

const fetchMock = jest.fn();
const toastShow = jest.fn();
const openModal = jest.fn();

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => fallback || key,
}));

jest.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: toastShow }),
}));

jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => fetchMock,
}));

jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({ openModal }),
}));

// Only the context is needed from here, not the media popup around it
jest.mock(
  '@gitroom/frontend/components/third-parties/third-party.media',
  () => {
    const { createContext, useContext } = jest.requireActual('react');
    const ThirdPartyContext = createContext({ id: '', data: [] });
    return {
      ThirdPartyContext,
      useThirdParty: () => useContext(ThirdPartyContext),
    };
  }
);

const PAGE = 'https://splatlabs.games/parents/homeschool?a=1&b=2';
const PAGE_HTML = PAGE.replace('&', '&amp;');
const channel = (id: string, identifier: string, stripLinks = false) =>
  ({ id, identifier, stripLinks } as any);
const x = channel('ch-x', 'x');
const bluesky = channel('ch-b', 'bluesky');
const mastodon = channel('ch-m', 'mastodon', true);
const value = (id: string, content: string) => ({
  id,
  content,
  delay: 0,
  media: [],
});

const answers: Record<string, unknown> = {};
const called = (path: string) =>
  fetchMock.mock.calls
    .filter(([url]) => url === path)
    .map(([, options]) => JSON.parse(options.body));

const renderComposer = () =>
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <ThirdPartyComposer />
    </SWRConfig>
  );

// The modal manager draws a modal away from the composer, so here it is
// drawn in a tree of its own too
const renderModal = (close = jest.fn()) => {
  render(<>{openModal.mock.calls[0][0].children(close)}</>);
  return close;
};

describe('ThirdPartyComposer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    for (const key of Object.keys(answers)) {
      delete answers[key];
    }
    answers['/third-party'] = [
      { id: 'saved-1', identifier: 'splatlabs', position: 'composer' },
      { id: 'saved-2', identifier: 'heygen', position: 'media' },
    ];
    answers['/third-party/function/saved-1/campaignPrepare'] = {
      campaigns: [
        { id: 'c1', name: 'Homeschool', key: 'homeschool', status: 'running' },
      ],
    };
    answers['/third-party/function/saved-1/campaignLinks'] = {
      links: {
        x: { [PAGE]: 'https://splatlabs.games/go/aaa' },
        bluesky: { [PAGE]: 'https://splatlabs.games/go/bbb' },
      },
    };
    fetchMock.mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => answers[url],
    }));

    useLaunchStore.setState({
      isCreateSet: false,
      loaded: true,
      selectedIntegrations: [x, bluesky, mastodon].map((integration) => ({
        integration,
        settings: {},
        ref: createRef(),
      })) as any,
      global: [value('g1', `<p>Read ${PAGE_HTML}.</p>`)],
      internal: [
        {
          integration: bluesky,
          integrationValue: [value('b1', `<p>Sky ${PAGE_HTML}</p>`)],
        },
      ],
    });
  });

  it('shows nothing until a composer third party is connected', async () => {
    answers['/third-party'] = [
      { id: 'saved-2', identifier: 'heygen', position: 'media' },
    ];
    const { container } = renderComposer();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/third-party'));
    expect(container.textContent).toBe('');
  });

  it('gives each channel its own link and its own text', async () => {
    renderComposer();
    fireEvent.click(await screen.findByRole('button', { name: 'Campaign' }));

    await waitFor(() => expect(openModal).toHaveBeenCalled());
    expect(called('/third-party/function/saved-1/campaignPrepare')).toEqual([
      { urls: [PAGE] },
    ]);

    const close = renderModal();
    expect(screen.getByText(PAGE)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add links' }));

    await waitFor(() => expect(close).toHaveBeenCalled());
    // A channel that strips links is left out, here and below
    expect(called('/third-party/function/saved-1/campaignLinks')).toEqual([
      { campaignId: 'c1', urls: [PAGE], channels: ['x', 'bluesky'] },
    ]);

    const state = useLaunchStore.getState();
    expect(state.global).toEqual([value('g1', `<p>Read ${PAGE_HTML}.</p>`)]);
    expect(
      state.internal.map((p) => [p.integration.id, p.integrationValue])
    ).toEqual([
      ['ch-b', [value('b1', '<p>Sky https://splatlabs.games/go/bbb</p>')]],
      // It followed the global text; now it has a copy, with the same id
      ['ch-x', [value('g1', '<p>Read https://splatlabs.games/go/aaa.</p>')]],
    ]);
    // The editor is told to load the text again
    expect(state.loaded).toBe(false);
    expect(toastShow).toHaveBeenCalledWith(expect.any(String), 'success');
  });

  it('shows why the admin refused a link and opens nothing', async () => {
    answers['/third-party/function/saved-1/campaignPrepare'] = {
      statusCode: 400,
      message: `${PAGE}: There is no page at /parents/homeschool.`,
    };
    renderComposer();
    fireEvent.click(await screen.findByRole('button', { name: 'Campaign' }));

    await waitFor(() =>
      expect(toastShow).toHaveBeenCalledWith(
        `${PAGE}: There is no page at /parents/homeschool.`,
        'warning'
      )
    );
    expect(openModal).not.toHaveBeenCalled();
    expect(useLaunchStore.getState().internal).toHaveLength(1);
  });

  it('asks nothing of the admin when the post has no page link', async () => {
    useLaunchStore.setState({
      global: [
        value(
          'g1',
          '<p>Old https://splatlabs.games/go/abc and example.com</p>'
        ),
      ],
      internal: [],
    });
    renderComposer();
    fireEvent.click(await screen.findByRole('button', { name: 'Campaign' }));

    await waitFor(() =>
      expect(toastShow).toHaveBeenCalledWith(expect.any(String), 'warning')
    );
    expect(called('/third-party/function/saved-1/campaignPrepare')).toEqual([]);
  });

  it('creates a campaign from the modal and selects it', async () => {
    answers['/third-party/function/saved-1/campaignCreate'] = {
      campaign: { id: 'c2', name: 'Winter', key: 'winter', status: 'running' },
    };
    renderComposer();
    fireEvent.click(await screen.findByRole('button', { name: 'Campaign' }));
    await waitFor(() => expect(openModal).toHaveBeenCalled());
    const close = renderModal();

    fireEvent.click(screen.getByRole('button', { name: 'Create campaign' }));
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('Homeschool on X'), {
        target: { value: 'Winter Sale!' },
      });
    });
    // The key follows the name
    await waitFor(() =>
      expect(
        (screen.getByPlaceholderText('homeschool-dec26') as HTMLInputElement)
          .value
      ).toBe('winter-sale')
    );
    fireEvent.click(screen.getByRole('button', { name: 'Create campaign' }));

    await waitFor(() =>
      expect(called('/third-party/function/saved-1/campaignCreate')).toEqual([
        expect.objectContaining({ name: 'Winter Sale!', key: 'winter-sale' }),
      ])
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add links' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(
      called('/third-party/function/saved-1/campaignLinks')[0].campaignId
    ).toBe('c2');
  });

  it('hides while a set is being made', async () => {
    useLaunchStore.setState({ isCreateSet: true });
    const { container } = renderComposer();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/third-party'));
    expect(container.textContent).toBe('');
  });
});
