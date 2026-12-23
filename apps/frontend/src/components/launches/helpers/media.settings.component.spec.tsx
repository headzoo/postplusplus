/**
 * @jest-environment ./jest.jsdom.environment.js
 */

import React from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { MediaComponentInner } from './media.settings.component';

const newFetch = jest.fn();
const show = jest.fn();

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => newFetch,
}));
jest.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show }),
}));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({
  useUser: () => ({ tier: { ai: false } }),
}));
jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ backendUrl: '' }),
}));
jest.mock('@gitroom/frontend/components/new-launch/store', () => ({
  useLaunchStore: () => jest.fn(),
}));
jest.mock(
  '@gitroom/frontend/components/launches/helpers/top.title.component',
  () => ({ TopTitle: () => null })
);
jest.mock('@gitroom/frontend/components/ui/icons', () => ({
  MagicWandIcon: () => null,
}));
jest.mock('@gitroom/react/form/button', () => ({ Button: () => null }));
jest.mock('@gitroom/react/form/select', () => ({
  Select: ({ children, label, value, onChange }: any) => (
    <label>
      {label}
      <select value={value} onChange={onChange}>
        {children}
      </select>
    </label>
  ),
}));

describe('MediaComponentInner captions', () => {
  const onSelect = jest.fn();
  const captions = { path: 'https://cdn.example.com/a.vtt', language: 'en' };
  const video = {
    id: 'media',
    name: 'video.mp4',
    path: 'https://cdn.example.com/video.mp4',
    thumbnail: '',
    alt: 'A family',
  };

  const open = (media: any) =>
    render(
      <MediaComponentInner
        media={media}
        onClose={jest.fn()}
        onSelect={onSelect}
      />
    );

  const saved = async () => {
    await act(async () => {
      fireEvent.click(screen.getByText('Save Changes'));
    });
    const call = newFetch.mock.calls.find(
      ([url]) => url === '/media/information'
    );
    return JSON.parse(call![1].body);
  };

  beforeEach(() => {
    jest.clearAllMocks();
    newFetch.mockResolvedValue({ ok: true, json: async () => ({}) });
  });

  it('uploads captions, starting on English, and saves the chosen language', async () => {
    const { container } = open(video);
    newFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ path: captions.path }),
    });

    expect(screen.queryByLabelText('Captions language')).toBeNull();
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(['1'], 'captions.srt')] },
    });

    const language = (await screen.findByLabelText(
      'Captions language'
    )) as HTMLSelectElement;
    expect(language.value).toBe('en');
    fireEvent.change(language, { target: { value: 'es' } });

    expect((await saved()).captions).toEqual({ ...captions, language: 'es' });
  });

  it('shows why a file was refused and keeps the captions there were', async () => {
    const { container } = open({ ...video, captions });
    newFetch.mockResolvedValueOnce({
      ok: false,
      json: async () => ({ message: 'The captions could not be read.' }),
    });

    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(['x'], 'captions.srt')] },
    });

    await waitFor(() =>
      expect(show).toHaveBeenCalledWith(
        'The captions could not be read.',
        'warning'
      )
    );
    await screen.findByText('Replace Captions');
    expect(await saved()).not.toHaveProperty('captions');
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ captions })
    );
  });

  it('leaves the library captions alone when the post has none', async () => {
    open(video);
    expect(await saved()).not.toHaveProperty('captions');
  });

  it('removes captions with an explicit null', async () => {
    open({ ...video, captions });
    fireEvent.click(screen.getByText('Remove Captions'));

    expect((await saved()).captions).toBeNull();
  });

  it('offers captions only for videos', () => {
    open({ ...video, path: 'https://cdn.example.com/image.png' });
    expect(screen.queryByText('Add Captions')).toBeNull();
  });
});
