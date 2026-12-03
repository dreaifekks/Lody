import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import type { SessionFilePayload, SessionId, WorkspaceId } from '@lody/shared';
import { currentWorkspaceIdAtom } from '@/atoms';
import { authTokenAtom, runtimeAtom } from '@/atoms/runtime';
import {
  downloadSessionFile,
  fetchSessionFileBlob,
  fetchSessionFilePreview,
  getSessionFilePreviewFromBytes,
  saveBlobAsFile,
} from '@/lib/session-file-download';
import { useAppCapabilityCheck } from '@/lib/app-platform';
import { isReadableKeptFile, readKeptFile, readKeptFileBytes } from './session-local-image-file';
import { isVideoSessionFile } from '@/lib/session-file-presentation';
import { resolveVideoMimeType } from '@/lib/video-file-preview';
import { usePostHog } from '@/lib/posthog-context';
import { capturePostHogEvent, getAnalyticsFileKind } from '@/lib/posthog-analytics';
import { toast } from '@/lib/toast';
import { useLatestRef } from '@/hooks/use-latest-ref';
import {
  SessionFilePreviewDialog,
  SessionFilePreviewPanel,
  type SessionFilePreviewStatus,
} from './session-file-preview-dialog';

/** Workspace credentials an attachment read needs; null until both are known. */
function useSessionFileAccess() {
  const workspaceId = useAtomValue(currentWorkspaceIdAtom) as WorkspaceId | null;
  const token = useAtomValue(authTokenAtom);
  const runtime = useAtomValue(runtimeAtom);
  const attachmentToken =
    runtime?.workspaceId === workspaceId ? runtime?.attachmentToken : undefined;
  return useMemo(
    () => (workspaceId && token ? { workspaceId, token, attachmentToken } : null),
    [attachmentToken, token, workspaceId]
  );
}

/**
 * Downloads attachments of one Session. `sessionId` is the rendering Session;
 * a block copied from another Session carries its own `storageSessionId`.
 */
export function useSessionFileDownload(sessionId: SessionId) {
  const { t } = useTranslation();
  const workspaceId = useAtomValue(currentWorkspaceIdAtom) as WorkspaceId | null;
  const uploads = useAppCapabilityCheck()('cloudSync');
  const access = useSessionFileAccess();
  const postHog = usePostHog();
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const download = useCallback(
    (file: SessionFilePayload) => {
      if (!workspaceId) return;
      const storageSessionId = file.storageSessionId ?? sessionId;
      // Where nothing uploads a file, it is read from the machine that keeps it.
      const runDownload =
        !uploads && isReadableKeptFile(file)
          ? () =>
              readKeptFile(file, workspaceId, storageSessionId).then((blob) =>
                saveBlobAsFile(blob, file.fileName || file.fileId)
              )
          : access
            ? () =>
                downloadSessionFile({
                  ...access,
                  sessionId: storageSessionId,
                  fileId: file.fileId,
                  encryption: file.encryption,
                  fileName: file.fileName,
                  mimeType: file.mimeType,
                })
            : null;
      if (!runDownload) return;
      capturePostHogEvent(postHog, 'file_preview/downloaded', {
        file_kind: getAnalyticsFileKind(file.fileName),
        source: 'attachment',
      });
      setDownloadingId(file.fileId);
      void runDownload()
        .catch(() => {
          toast.error(t('sessions.fileDownloadFailed', { name: file.fileName }));
        })
        .finally(() => setDownloadingId((current) => (current === file.fileId ? null : current)));
    },
    [access, postHog, sessionId, t, uploads, workspaceId]
  );
  return { download, downloadingId };
}

/**
 * Fetches the bounded text prefix shown by the preview. A newer file (or an
 * unmount) aborts the older request, so a late response never overwrites the
 * state of the file currently on screen.
 */
export function useSessionFilePreviewStatus(
  file: SessionFilePayload,
  sessionId: SessionId
): SessionFilePreviewStatus {
  const { t } = useTranslation();
  const workspaceId = useAtomValue(currentWorkspaceIdAtom) as WorkspaceId | null;
  const uploads = useAppCapabilityCheck()('cloudSync');
  const access = useSessionFileAccess();
  // Credentials are read at fetch time: a token refresh must not reload the
  // preview already on screen, only a different file (or regained access) does.
  const accessRef = useLatestRef(access);
  const hasAccess = access !== null;
  const kept = !uploads && isReadableKeptFile(file);
  const [status, setStatus] = useState<SessionFilePreviewStatus>({ kind: 'loading' });
  const storageSessionId = file.storageSessionId ?? sessionId;
  const { fileId, fileName, mimeType, encryption, sizeBytes } = file;
  const isVideo = isVideoSessionFile({ fileName, mimeType });
  useEffect(() => {
    const current = accessRef.current;
    if (!workspaceId || (!kept && (!hasAccess || !current))) {
      setStatus({
        kind: 'error',
        message: t('sessions.filePreviewUnavailable', 'Preview unavailable'),
      });
      return undefined;
    }
    const controller = new AbortController();
    let objectUrl: string | undefined;
    setStatus({ kind: 'loading' });

    if (isVideo) {
      const loadVideoBlob = kept
        ? () => readKeptFile(file, workspaceId, storageSessionId)
        : () =>
            fetchSessionFileBlob({
              ...current!,
              sessionId: storageSessionId,
              fileId,
              encryption,
              mimeType: resolveVideoMimeType(fileName, mimeType) ?? mimeType,
              sizeBytes,
              signal: controller.signal,
              onProgress: ({ loadedBytes, totalBytes }) => {
                if (controller.signal.aborted) return;
                setStatus({ kind: 'loading', loadedBytes, totalBytes });
              },
            });
      void loadVideoBlob()
        .then((blob) => {
          if (controller.signal.aborted) return;
          objectUrl = URL.createObjectURL(blob);
          setStatus({ kind: 'video', src: objectUrl });
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setStatus({
            kind: 'error',
            message: t('sessions.videoPreview.loadFailed', 'Could not load video'),
          });
        });
      return () => {
        controller.abort();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
    }

    const loadPreview = kept
      ? () =>
          readKeptFileBytes(file, workspaceId, storageSessionId).then((bytes) =>
            getSessionFilePreviewFromBytes(bytes, sizeBytes)
          )
      : () =>
          fetchSessionFilePreview({
            ...current!,
            sessionId: storageSessionId,
            fileId,
            encryption,
            sizeBytes,
            signal: controller.signal,
          });
    void loadPreview()
      .then((result) => {
        if (controller.signal.aborted) return;
        setStatus({ kind: 'loaded', text: result.text, truncated: result.truncated });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        // 4xx / network → degrade to a downloadable error state. A kept file
        // says why, which names the machine when that one is out of reach.
        const reason = kept && error instanceof Error ? error.message : '';
        setStatus({
          kind: 'error',
          message: `${t('sessions.filePreviewFailed', 'Could not load preview')}${reason ? `: ${reason}` : ''}`,
        });
      });
    return () => controller.abort();
  }, [
    accessRef,
    encryption,
    file,
    fileId,
    fileName,
    hasAccess,
    isVideo,
    kept,
    mimeType,
    sizeBytes,
    storageSessionId,
    t,
    workspaceId,
  ]);
  return status;
}

/** A desktop side-panel tab showing one attachment. */
export function SessionFileAttachmentPane({
  file,
  sessionId,
  active = true,
  className,
}: {
  file: SessionFilePayload;
  /** The Session whose message carried the attachment. */
  sessionId: SessionId;
  active?: boolean;
  className?: string;
}) {
  const status = useSessionFilePreviewStatus(file, sessionId);
  const { download, downloadingId } = useSessionFileDownload(sessionId);
  return (
    <SessionFilePreviewPanel
      variant="pane"
      file={file}
      status={status}
      active={active}
      onDownload={download}
      isDownloading={downloadingId === file.fileId}
      className={className}
    />
  );
}

/** Mobile Drawer, or a Dialog where the host has no side panel to open a tab in. */
export function SessionFileAttachmentPreviewDialog({
  file,
  sessionId,
  onClose,
  onDownload,
  isDownloading,
}: {
  file: SessionFilePayload;
  sessionId: SessionId;
  onClose: () => void;
  onDownload?: (file: SessionFilePayload) => void;
  isDownloading: boolean;
}) {
  const status = useSessionFilePreviewStatus(file, sessionId);
  return (
    <SessionFilePreviewDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      file={file}
      status={status}
      onDownload={onDownload}
      isDownloading={isDownloading}
    />
  );
}
