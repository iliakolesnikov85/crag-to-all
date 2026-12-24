import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  createCrag,
  deleteCrag,
  listCrags,
  patchCragSettings,
  type CragCreateInput,
  type CragSettingsPatch,
} from '../api/client';
import { queryKeys } from '../api/queryClient';
import { EditConflictError, saveWithRebase } from '../api/saveWithRebase';
import { useCragsQuery } from '../api/useCragsQuery';
import { useAuthSession } from '../auth/useAuthSession';
import Button from '../components/ui/Button';
import CragManageModal from '../components/editors/CragManageModal';
import { confirm } from '../context/ConfirmContext';
import { usePageHead } from '../utils/browser/usePageHead';
import { formatDateTime } from '../utils/common/formatDate';
import type { Crag } from '../types';
import { rebaseCragSettings, type CragSettingsBase } from '../utils/editors/rebase';
import NotFound from './NotFound';
import './CragManagePage.scss';

const PAGE_HEAD = {
  title: 'Manage crags - Crag Explorer',
  description: 'Create, rename, publish, and remove crag guidebooks.',
};

type Editor =
  | { mode: 'create' }
  | { mode: 'edit'; crag: Crag };

/** The settings a save of `crag` starts from. */
function settingsBase(crag: Crag, version: number): CragSettingsBase & { version: number } {
  return { name: crag.cragName, published: crag.published, country: crag.country, version };
}

function errorText(error: unknown, fallback: string): string | null {
  if (!error) return null;
  return error instanceof Error ? error.message : fallback;
}

function formatUpdatedAt(value: string | undefined): string {
  return value ? formatDateTime(value) : '';
}

const CragManagePage: React.FC = () => {
  usePageHead(() => PAGE_HEAD, []);
  const account = useAuthSession();
  const cragsQuery = useCragsQuery();
  const queryClient = useQueryClient();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [editorSession, setEditorSession] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  // Set when a save reported a conflict: the next save puts these settings over the other change.
  const [overwrite, setOverwrite] = useState(false);

  const refreshCrag = async (cragId?: string) => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.cragsAll });
    if (cragId) {
      await queryClient.invalidateQueries({ queryKey: queryKeys.cragAll(cragId) });
    }
  };

  const saveCreate = useMutation({
    mutationFn: (input: CragCreateInput) => createCrag(input),
    onSuccess: async () => {
      await refreshCrag();
      setEditor(null);
    },
    onError: (error) => {
      console.error('Failed to create crag:', error);
    },
  });

  const saveEdit = useMutation({
    mutationFn: (input: {
      cragId: string;
      base: CragSettingsBase & { version: number };
      patch: CragSettingsPatch;
      overwrite: boolean;
    }) => (
      saveWithRebase({
        base: input.base,
        patch: input.patch,
        overwrite: input.overwrite,
        send: (version, patch) => patchCragSettings(input.cragId, version, patch),
        fetchLatest: async () => {
          const latest = (await listCrags()).find((crag) => crag.id === input.cragId);
          return latest && typeof latest.version === 'number' ? settingsBase(latest, latest.version) : null;
        },
        rebase: rebaseCragSettings,
        goneMessage: 'Someone else deleted this crag, so your change was not saved.',
      })
    ),
    onSuccess: async (_saved, input) => {
      await refreshCrag(input.cragId);
      setEditor(null);
    },
    onError: async (error, input) => {
      console.error('Failed to save crag:', error);
      if (!(error instanceof EditConflictError)) return;
      setOverwrite(true);
      await refreshCrag(input.cragId);
    },
  });

  const removeCrag = useMutation({
    mutationFn: (cragId: string) => deleteCrag(cragId),
    onSuccess: async (_saved, cragId) => {
      await refreshCrag(cragId);
    },
    onError: (error) => {
      console.error('Failed to delete crag:', error);
    },
  });

  if (account?.superadmin !== true) return <NotFound />;

  const busy = saveCreate.isPending || saveEdit.isPending || removeCrag.isPending;
  const crags = cragsQuery.data ?? [];

  const openEditor = (next: Editor) => {
    saveCreate.reset();
    saveEdit.reset();
    setActionError(null);
    setOverwrite(false);
    setEditorSession((value) => value + 1);
    setEditor(next);
  };

  const handleDelete = async (crag: Crag) => {
    if (busy || crag.sectorCount !== 0) return;
    let confirmed = false;
    try {
      confirmed = await confirm({
        title: 'Delete crag',
        message: `Delete ${crag.cragName}? This cannot be undone.`,
        confirmLabel: 'Delete',
        destructive: true,
      });
    } catch (error) {
      console.error('Failed to confirm crag delete:', error);
      return;
    }
    if (!confirmed) return;
    removeCrag.mutate(crag.id);
  };

  const handleCreate = (input: CragCreateInput) => {
    if (busy) return;
    setActionError(null);
    saveCreate.mutate(input);
  };

  const handleSave = (patch: CragSettingsPatch) => {
    if (busy || editor?.mode !== 'edit') return;
    const crag = editor.crag;
    if (typeof crag.version !== 'number') {
      setActionError('Reload the page before saving this crag.');
      return;
    }
    if (
      patch.name === undefined
      && patch.published === undefined
      && patch.country === undefined
    ) return;
    setActionError(null);
    saveEdit.mutate({ cragId: crag.id, base: settingsBase(crag, crag.version), patch, overwrite });
  };

  const modalError = editor?.mode === 'create'
    ? errorText(saveCreate.error, 'Could not create the crag.')
    : actionError ?? errorText(saveEdit.error, 'Could not save the crag.');

  return (
    <div className="page crag-manage">
      <div className="crag-manage__header">
        <h1 className="crag-manage__title">Manage crags</h1>
        <Button type="button" onClick={() => openEditor({ mode: 'create' })} disabled={busy}>
          Add crag
        </Button>
      </div>
      {cragsQuery.isPending ? <p className="crag-manage__status">Loading crags...</p> : null}
      {cragsQuery.isError ? (
        <p className="crag-manage__error" role="alert">
          {errorText(cragsQuery.error, 'Failed to load crags.')}
        </p>
      ) : null}
      {removeCrag.error ? (
        <p className="crag-manage__error" role="alert">
          {errorText(removeCrag.error, 'Could not delete the crag.')}
        </p>
      ) : null}
      <div className="crag-manage__table-wrap">
        <table className="crag-manage__table">
          <thead>
            <tr>
              <th>Id</th>
              <th>Name</th>
              <th>Source</th>
              <th>Sectors</th>
              <th>Published</th>
              <th>Updated</th>
              <th className="crag-manage__actions">Actions</th>
            </tr>
          </thead>
          <tbody>
            {crags.map((crag) => (
              <tr key={crag.id}>
                <td className="crag-manage__id">{crag.id}</td>
                <td className="crag-manage__name">{crag.cragName}</td>
                <td className="crag-manage__source" data-label="Source">{crag.source ?? ''}</td>
                <td className="crag-manage__sectors" data-label="Sectors">
                  {typeof crag.sectorCount === 'number' ? crag.sectorCount : ''}
                </td>
                <td className="crag-manage__published" data-label="Published">
                  {crag.published === false ? 'No' : 'Yes'}
                </td>
                <td className="crag-manage__updated" data-label="Updated" title={crag.updatedAt}>
                  {formatUpdatedAt(crag.updatedAt)}
                </td>
                <td className="crag-manage__actions">
                  <div className="crag-manage__action-buttons">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      aria-label={`Edit ${crag.cragName}`}
                      disabled={busy}
                      onClick={() => openEditor({ mode: 'edit', crag })}
                    >
                      Edit
                    </Button>
                    {crag.sectorCount === 0 ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="danger"
                        aria-label={`Delete ${crag.cragName}`}
                        disabled={busy}
                        onClick={() => {
                          void handleDelete(crag);
                        }}
                      >
                        Delete
                      </Button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!cragsQuery.isPending && crags.length === 0 ? (
          <p className="crag-manage__status">No crags yet.</p>
        ) : null}
      </div>
      {editor ? (
        <CragManageModal
          key={editorSession}
          mode={editor.mode}
          crag={editor.mode === 'edit' ? editor.crag : null}
          saving={saveCreate.isPending || saveEdit.isPending}
          error={modalError}
          onClose={() => {
            if (busy) return;
            setEditor(null);
          }}
          onCreate={handleCreate}
          onSave={handleSave}
        />
      ) : null}
    </div>
  );
};

export default CragManagePage;
