'use client';

import { EventEmitter } from 'events';
import React, { FC, useCallback, useEffect, useRef, useState } from 'react';
import { TopTitle } from '@gitroom/frontend/components/launches/helpers/top.title.component';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';
import { useLaunchStore } from '@gitroom/frontend/components/new-launch/store';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { MagicWandIcon } from '@gitroom/frontend/components/ui/icons';
import { Button } from '@gitroom/react/form/button';
import { Select } from '@gitroom/react/form/select';

type MediaCaptions = { path: string; language: string };

// Two-letter codes only: X doesn't accept anything longer
const captionLanguages = [
  { code: 'en', name: 'English' },
  { code: 'ar', name: 'Arabic' },
  { code: 'zh', name: 'Chinese' },
  { code: 'nl', name: 'Dutch' },
  { code: 'fr', name: 'French' },
  { code: 'de', name: 'German' },
  { code: 'he', name: 'Hebrew' },
  { code: 'hi', name: 'Hindi' },
  { code: 'id', name: 'Indonesian' },
  { code: 'it', name: 'Italian' },
  { code: 'ja', name: 'Japanese' },
  { code: 'ko', name: 'Korean' },
  { code: 'pl', name: 'Polish' },
  { code: 'pt', name: 'Portuguese' },
  { code: 'ru', name: 'Russian' },
  { code: 'es', name: 'Spanish' },
  { code: 'tr', name: 'Turkish' },
  { code: 'uk', name: 'Ukrainian' },
  { code: 'vi', name: 'Vietnamese' },
];

const postUrlEmitter = new EventEmitter();

export const MediaSettingsLayout = () => {
  const [showPostSelector, setShowPostSelector] = useState(false);
  const [media, setMedia] = useState(undefined);
  const [callback, setCallback] = useState<{
    callback: (tag: {
      id: string;
      name: string;
      path: string;
      thumbnail: string;
      alt: string;
    }) => void;
    // eslint-disable-next-line @typescript-eslint/no-empty-function
  } | null>({
    callback: (params: {
      id: string;
      name: string;
      path: string;
      thumbnail: string;
      alt: string;
    }) => {},
  } as any);
  useEffect(() => {
    postUrlEmitter.on(
      'show',
      (params: {
        media: any;
        callback: (url: {
          id: string;
          name: string;
          path: string;
          thumbnail: string;
          alt: string;
        }) => void;
      }) => {
        setCallback(params);
        setMedia(params.media);
        setShowPostSelector(true);
      }
    );
    return () => {
      setShowPostSelector(false);
      setCallback(null);
      setMedia(undefined);
      postUrlEmitter.removeAllListeners();
    };
  }, []);
  const close = useCallback(() => {
    setShowPostSelector(false);
    setCallback(null);
    setMedia(undefined);
  }, []);
  if (!showPostSelector) {
    return <></>;
  }
  return (
    <MediaComponentInner
      media={media}
      onClose={close}
      onSelect={callback?.callback!}
    />
  );
};

export const useMediaSettings = () => {
  return useCallback((media: any) => {
    return new Promise((resolve) => {
      postUrlEmitter.emit('show', {
        media,
        callback: (value: any) => {
          resolve(value);
        },
      });
    });
  }, []);
};

export const CreateThumbnail: FC<{
  onSelect: (blob: Blob, timestampMs: number) => void;
  media:
    | {
        id: string;
        name: string;
        path: string;
        thumbnail?: string;
        alt?: string;
      }
    | undefined;
  altText?: string;
  onAltTextChange?: (altText: string) => void;
}> = (props) => {
  const { onSelect, media } = props;
  const { backendUrl } = useVariables();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);

  const handleLoadedMetadata = useCallback(() => {
    setDuration(videoRef?.current?.duration);
    setIsLoaded(true);
  }, []);

  const handleTimeUpdate = useCallback(() => {
    setCurrentTime(videoRef?.current?.currentTime);
  }, []);

  const handleSeek = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const time = parseFloat(e.target.value);
    if (videoRef.current) {
      videoRef.current.currentTime = time;
      setCurrentTime(time);
    }
  }, []);

  const captureFrame = useCallback(async () => {
    setIsCapturing(true);

    try {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');

      if (!ctx) {
        setIsCapturing(false);
        return;
      }

      // Set canvas dimensions to match video
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;

      // Draw current frame to canvas
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      // Get timestamp in milliseconds
      const timestampMs = Math.round(currentTime * 1000);

      // Convert canvas to blob
      canvas.toBlob(
        (blob: Blob | null) => {
          if (blob) {
            onSelect(blob, timestampMs);
          }
          setIsCapturing(false);
        },
        'image/jpeg',
        0.8
      );
    } catch (error) {
      console.error('Error capturing frame:', error);
      setIsCapturing(false);

      // Fallback: try to capture using a different approach
      try {
        const video = videoRef.current;
        if (video) {
          // Create a temporary canvas element
          const tempCanvas = document.createElement('canvas');
          const tempCtx = tempCanvas.getContext('2d');

          if (tempCtx) {
            tempCanvas.width = video.videoWidth;
            tempCanvas.height = video.videoHeight;
            tempCtx.drawImage(video, 0, 0);

            // Get timestamp in milliseconds
            const timestampMs = Math.round(currentTime * 1000);

            tempCanvas.toBlob(
              (blob: Blob | null) => {
                if (blob) {
                  onSelect(blob, timestampMs);
                }
                setIsCapturing(false);
              },
              'image/jpeg',
              0.8
            );
          }
        }
      } catch (fallbackError) {
        console.error('Fallback capture also failed:', fallbackError);
        alert(
          'Unable to capture frame. This might be due to CORS restrictions on the video source.'
        );
        setIsCapturing(false);
      }
    }
  }, [onSelect, currentTime]);

  const formatTime = useCallback((seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  }, []);

  if (!media) return null;

  return (
    <div className="flex flex-col space-y-4">
      <div className="relative bg-black rounded-lg overflow-hidden">
        <video
          ref={videoRef}
          src={
            backendUrl + '/public/stream?url=' + encodeURIComponent(media.path)
          }
          className="w-full h-[200px] object-contain"
          onLoadedMetadata={handleLoadedMetadata}
          onTimeUpdate={handleTimeUpdate}
          muted
          preload="metadata"
          crossOrigin="anonymous"
        />
        <canvas ref={canvasRef} className="hidden" />
      </div>

      {isLoaded && (
        <>
          <div className="flex flex-col space-y-2">
            <input
              type="range"
              min="0"
              max={duration}
              step="0.1"
              value={currentTime}
              onChange={handleSeek}
              className="w-full h-2 bg-fifth rounded-lg appearance-none cursor-pointer slider"
              style={{
                background: `linear-gradient(to right, #4f46e5 0%, #4f46e5 ${
                  (currentTime / duration) * 100
                }%, #374151 ${(currentTime / duration) * 100}%, #374151 100%)`,
              }}
            />
            <div className="flex justify-between text-sm text-textColor">
              <span>{formatTime(currentTime)}</span>
              <span>{formatTime(duration)}</span>
            </div>
          </div>

          <div className="flex justify-center">
            <button
              onClick={captureFrame}
              disabled={isCapturing}
              className="bg-forth text-white px-6 py-2 rounded-lg hover:bg-opacity-80 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isCapturing ? 'Capturing...' : 'Select This Frame'}
            </button>
          </div>
        </>
      )}

      <style jsx>{`
        .slider::-webkit-slider-thumb {
          appearance: none;
          width: 20px;
          height: 20px;
          border-radius: 50%;
          background: #4f46e5;
          cursor: pointer;
          border: 2px solid #ffffff;
          box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
        }

        .slider::-moz-range-thumb {
          width: 20px;
          height: 20px;
          border-radius: 50%;
          background: #4f46e5;
          cursor: pointer;
          border: 2px solid #ffffff;
          box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
        }
      `}</style>
    </div>
  );
};

export const MediaComponentInner: FC<{
  onClose: () => void;
  onSelect: (media: {
    id: string;
    name: string;
    path: string;
    thumbnail: string;
    alt: string;
  }) => void;
  media:
    | {
        id: string;
        name: string;
        path: string;
        thumbnail: string;
        alt: string;
        captions?: MediaCaptions | null;
        thumbnailTimestamp?: number;
      }
    | undefined;
}> = (props) => {
  const { onClose, onSelect, media } = props;
  const setActivateExitButton = useLaunchStore((e) => e.setActivateExitButton);
  const newFetch = useFetch();
  const user = useUser();
  const t = useT();
  const toaster = useToaster();
  const [newThumbnail, setNewThumbnail] = useState<string | null>(null);
  const [isEditingThumbnail, setIsEditingThumbnail] = useState(false);
  const [altText, setAltText] = useState<string>(media?.alt || '');
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const canGenerateAlt =
    !!user?.tier?.ai && !!media?.id && !hasExtension(media?.path, 'mp4');
  const [thumbnail, setThumbnail] = useState<string | null>(
    props.media?.thumbnail || null
  );
  const [thumbnailTimestamp, setThumbnailTimestamp] = useState<number | null>(
    props.media?.thumbnailTimestamp || null
  );
  const captionsInputRef = useRef<HTMLInputElement>(null);
  const [captions, setCaptions] = useState<MediaCaptions | null>(
    props.media?.captions || null
  );
  const [uploadingCaptions, setUploadingCaptions] = useState(false);

  useEffect(() => {
    setActivateExitButton(false);
    return () => {
      setActivateExitButton(true);
    };
  }, []);

  const captionsChanged = captions !== (props.media?.captions || null);

  const save = useCallback(async () => {
    setLoading(true);
    let path = thumbnail || '';
    if (newThumbnail) {
      const blob = await (await fetch(newThumbnail)).blob();
      const formData = new FormData();
      formData.append('file', blob, 'media.jpg');
      formData.append('preventSave', 'true');
      const data = await (
        await newFetch('/media/upload-simple', {
          method: 'POST',
          body: formData,
        })
      ).json();
      path = data.path;
    }

    const media = await (
      await newFetch('/media/information', {
        method: 'POST',
        body: JSON.stringify({
          id: props.media.id,
          alt: altText,
          thumbnail: path,
          thumbnailTimestamp: thumbnailTimestamp,
          // Only when changed: a post can hold media without its captions, and
          // saving something else must not erase them from the library
          ...(captionsChanged ? { captions } : {}),
        }),
      })
    ).json();

    onSelect(captionsChanged ? media : { ...media, captions });
    onClose();
  }, [altText, newThumbnail, thumbnail, thumbnailTimestamp, captions]);

  const uploadCaptions = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) {
        return;
      }

      const fallback = t(
        'failed_to_upload_captions',
        'Failed to upload the captions'
      );
      setUploadingCaptions(true);
      try {
        const formData = new FormData();
        formData.append('file', file);
        const response = await newFetch('/media/upload-captions', {
          method: 'POST',
          body: formData,
        });
        const body = await response.json();
        if (!response.ok || !body?.path) {
          toaster.show(
            typeof body?.message === 'string' ? body.message : fallback,
            'warning'
          );
          return;
        }

        setCaptions((current) => ({
          path: body.path,
          language: current?.language || 'en',
        }));
      } catch {
        toaster.show(fallback, 'warning');
      } finally {
        setUploadingCaptions(false);
      }
    },
    [newFetch, t, toaster]
  );

  const generateAlt = useCallback(async () => {
    if (!media?.id || generating || loading) {
      return;
    }

    setGenerating(true);
    try {
      const response = await newFetch('/media/generate-alt', {
        method: 'POST',
        body: JSON.stringify({ id: media.id }),
      });

      if (!response.ok) {
        let message = t(
          'failed_to_generate_alt_text',
          'Failed to generate alt text'
        );
        try {
          const body = await response.json();
          if (typeof body?.message === 'string' && body.message) {
            message = body.message;
          }
        } catch {
          // keep the fallback message
        }
        toaster.show(message, 'warning');
        return;
      }

      const updated = await response.json();
      if (typeof updated?.alt !== 'string' || !updated.alt) {
        toaster.show(
          t('failed_to_generate_alt_text', 'Failed to generate alt text'),
          'warning'
        );
        return;
      }

      setAltText(updated.alt);
    } catch {
      toaster.show(
        t('failed_to_generate_alt_text', 'Failed to generate alt text'),
        'warning'
      );
    } finally {
      setGenerating(false);
    }
  }, [generating, loading, media?.id, newFetch, t, toaster]);

  return (
    <div className="mt-[10px] flex flex-col gap-[20px] min-w-0 w-full">
      <div className="flex flex-col space-y-2 min-w-0">
        <label className="text-sm text-textColor font-medium">
          Alt Text (for accessibility)
        </label>
        <textarea
          value={altText}
          onChange={(e) => setAltText(e.target.value)}
          placeholder="Describe the image/video content..."
          rows={3}
          className="w-full min-w-0 box-border px-3 py-2 min-h-[80px] bg-fifth border border-tableBorder rounded-lg text-textColor placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-forth focus:border-transparent resize-y"
        />
        {canGenerateAlt && (
          <Button
            type="button"
            secondary
            onClick={generateAlt}
            disabled={loading}
            loading={generating}
            className="w-full min-w-0"
            innerClassName="gap-[8px] min-w-0"
          >
            <MagicWandIcon />
            <span className="truncate">
              {t('generate_alt_text_with_ai', 'Generate alt text with AI')}
            </span>
          </Button>
        )}
      </div>
      {hasExtension(media?.path, 'mp4') && (
        <>
          {!isEditingThumbnail && (
            <div className="flex flex-col space-y-2 min-w-0">
              <span className="text-sm text-textColor font-medium">
                {t('captions', 'Captions')}
              </span>
              <span className="text-sm text-textColor opacity-70">
                {t(
                  'captions_description',
                  'A .srt or .vtt file, shown on X and Bluesky.'
                )}
              </span>
              <input
                ref={captionsInputRef}
                type="file"
                accept=".srt,.vtt"
                className="hidden"
                onChange={uploadCaptions}
              />
              {captions && (
                <Select
                  label={t('captions_language', 'Captions language')}
                  name="captionsLanguage"
                  disableForm={true}
                  hideErrors={true}
                  value={captions.language}
                  onChange={(e) =>
                    setCaptions({ ...captions, language: e.target.value })
                  }
                >
                  {!captionLanguages.some(
                    (p) => p.code === captions.language
                  ) && (
                    <option value={captions.language}>
                      {captions.language}
                    </option>
                  )}
                  {captionLanguages.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              )}
              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  disabled={loading || uploadingCaptions}
                  onClick={() => captionsInputRef.current?.click()}
                  className="bg-third text-textColor px-4 sm:px-6 py-2 rounded-lg hover:bg-opacity-80 transition-all flex-1 min-w-0 border border-tableBorder"
                >
                  {uploadingCaptions
                    ? t('uploading', 'Uploading...')
                    : captions
                    ? t('replace_captions', 'Replace Captions')
                    : t('add_captions', 'Add Captions')}
                </button>
                {captions && (
                  <button
                    type="button"
                    disabled={loading || uploadingCaptions}
                    onClick={() => setCaptions(null)}
                    className="bg-red-600 text-white px-4 sm:px-6 py-2 rounded-lg hover:bg-opacity-80 transition-all flex-1 min-w-0 border border-red-700"
                  >
                    {t('remove_captions', 'Remove Captions')}
                  </button>
                )}
              </div>
            </div>
          )}
          <div>
            {!isEditingThumbnail ? (
              <div className="flex flex-col">
                {/* Show existing thumbnail if it exists */}
                {(newThumbnail || thumbnail) && (
                  <div className="flex flex-col space-y-2">
                    <span className="text-sm text-textColor">
                      Current Thumbnail:
                    </span>
                    <img
                      src={newThumbnail || thumbnail}
                      alt="Current thumbnail"
                      className="max-w-full max-h-[500px] object-contain rounded-lg border border-tableBorder"
                    />
                  </div>
                )}

                {/* Action Buttons */}
                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    disabled={loading}
                    onClick={() => setIsEditingThumbnail(true)}
                    className="bg-third text-textColor px-4 sm:px-6 py-2 rounded-lg hover:bg-opacity-80 transition-all flex-1 min-w-0 border border-tableBorder"
                  >
                    {media.thumbnail || newThumbnail
                      ? 'Edit Thumbnail'
                      : 'Create Thumbnail'}
                  </button>
                  {(thumbnail || newThumbnail) && (
                    <button
                      disabled={loading}
                      onClick={() => {
                        setNewThumbnail(null);
                        setThumbnail(null);
                      }}
                      className="bg-red-600 text-white px-4 sm:px-6 py-2 rounded-lg hover:bg-opacity-80 transition-all flex-1 min-w-0 border border-red-700"
                    >
                      Clear Thumbnail
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div>
                {/* Back button */}
                <div className="flex justify-start">
                  <button
                    onClick={() => setIsEditingThumbnail(false)}
                    className="text-textColor hover:text-white transition-colors flex items-center space-x-2"
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      xmlns="http://www.w3.org/2000/svg"
                    >
                      <path
                        d="M19 12H5M12 19L5 12L12 5"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span>Back</span>
                  </button>
                </div>

                {/* Thumbnail Editor */}
                <CreateThumbnail
                  onSelect={(blob: Blob, timestampMs: number) => {
                    // Convert blob to base64 or handle as needed
                    const reader = new FileReader();
                    reader.onload = () => {
                      // You can handle the result here - for now just call onSelect with the blob URL
                      const url = URL.createObjectURL(blob);
                      setNewThumbnail(url);
                      setThumbnailTimestamp(timestampMs);
                      setIsEditingThumbnail(false);
                    };
                    reader.readAsDataURL(blob);
                  }}
                  media={media}
                  altText={altText}
                  onAltTextChange={setAltText}
                />
              </div>
            )}
          </div>
        </>
      )}

      {!isEditingThumbnail && (
        <div className="flex gap-2 !mt-[20px] min-w-0">
          <button
            disabled={loading || generating}
            onClick={onClose}
            className="flex-1 min-w-0 bg-gray-600 text-white px-4 sm:px-6 py-2 rounded-lg hover:bg-opacity-80 transition-all"
          >
            Cancel
          </button>
          <button
            onClick={save}
            disabled={loading || generating || uploadingCaptions}
            className="flex-1 min-w-0 bg-forth text-white px-4 sm:px-6 py-2 rounded-lg hover:bg-opacity-80 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Save Changes
          </button>
        </div>
      )}
    </div>
  );
};
