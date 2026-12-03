import { useAtomValue } from 'jotai';
import { boardEnabledAtom } from '@/atoms/settings';
import { BoardMembershipDialog } from '../boards/board-membership-dialog';
import { useState } from 'react';
import { PanelsTopLeft, Share2, Users } from 'lucide-react';
import { useSessionSharing } from '@/hooks/use-session-sharing';
import { useWorkspaceMembers } from '@/hooks/use-workspace-members';
import { SessionAccessControl } from '@/components/session-sharing';
import { useTranslation } from 'react-i18next';
import * as stylex from '@stylexjs/stylex';
import { useAppCapability } from '@/lib/app-platform';
import type { SessionMeta, WorkspaceId } from '@lody/shared';
import {
  MobileSessionMenuSheet,
  type MobileSessionMenuSheetProps,
} from '@/components/mobile/mobile-session-menu-sheet';
import { SessionShareDialog } from './session-share-dialog';

const styles = stylex.create({
  shareGlyph: {
    width: 'calc(var(--spacing) * 3.5)',
    height: 'calc(var(--spacing) * 3.5)',
  },
});

/** Mobile hides SessionHeaderMenu, so its native menu owns a separate entry. */
export function SessionShareMobileMenu({
  workspaceId,
  session,
  ...menu
}: MobileSessionMenuSheetProps & {
  workspaceId: WorkspaceId | null;
  /** The active persisted Tab; drafts/viewers must pass null. */
  session: SessionMeta | null;
}) {
  const { t } = useTranslation();
  const available = useAppCapability('teamSharing');
  const boardsEnabled = useAtomValue(boardEnabledAtom);
  const [boardOpen, setBoardOpen] = useState(false);
  const actions = [
    ...menu.actions,
    ...(boardsEnabled && session && !session.isArchived && session.boardRole !== 'coordinator'
      ? [
          {
            id: 'board',
            icon: <PanelsTopLeft />,
            label: session.boardId
              ? t('boards.remove', 'Remove from board')
              : t('boards.join', 'Join board'),
            onClick: () => setBoardOpen(true),
          },
        ]
      : []),
  ];
  const [sharing, setSharing] = useState(false);
  const [teamAccess, setTeamAccess] = useState(false);
  const enabled = available && workspaceId !== null && session !== null;
  return (
    <>
      <MobileSessionMenuSheet
        {...menu}
        actions={
          enabled
            ? [
                ...actions,
                {
                  id: 'team-access',
                  icon: <Users />,
                  label: t('sessions.access.teamAccess', 'Team access'),
                  onClick: () => setTeamAccess(true),
                },
                {
                  id: 'public-share',
                  icon: <Share2 {...stylex.props(styles.shareGlyph)} />,
                  label: t('sharing.manager.title', 'Share'),
                  onClick: () => setSharing(true),
                },
              ]
            : actions
        }
      />
      {boardOpen && session ? (
        <BoardMembershipDialog session={session} onClose={() => setBoardOpen(false)} />
      ) : null}
      {enabled && teamAccess && (
        <MobileSessionAccessDialog
          session={session}
          workspaceId={workspaceId}
          onClose={() => setTeamAccess(false)}
        />
      )}
      {enabled && sharing && (
        <SessionShareDialog
          workspaceId={workspaceId}
          session={session}
          onClose={() => setSharing(false)}
        />
      )}
    </>
  );
}

function MobileSessionAccessDialog({
  session,
  workspaceId,
  onClose,
}: {
  session: SessionMeta;
  workspaceId: WorkspaceId;
  onClose: () => void;
}) {
  const {
    members,
    isLoading: membersLoading,
    error: membersError,
    retry: retryMembers,
  } = useWorkspaceMembers();
  const sharing = useSessionSharing({
    workspaceId,
    members,
    membersLoading,
    membersError,
    retryMembers,
  });
  return (
    <SessionAccessControl
      state={sharing.resolve(session)}
      presentation="dialog"
      onClose={onClose}
    />
  );
}
