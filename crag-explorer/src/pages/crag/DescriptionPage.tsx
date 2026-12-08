import React, { useState } from 'react';
import { MdDelete, MdEdit } from 'react-icons/md';
import { usePatchCrag } from '../../api/useCragMutations';
import { canEditCrag } from '../../api/permissions';
import { useCanEditCrag } from '../../auth/useAuthSession';
import Button from '../../components/ui/Button';
import DescriptionSectionModal from '../../components/editors/DescriptionSectionModal';
import { confirm } from '../../context/ConfirmContext';
import { useCrag } from '../../context/CragContext';
import type { DescriptionSection } from '../../types';
import { paragraphsToHtml } from '../../utils/editors/descriptionHtml';
import './DescriptionPage.scss';

const MISSING_VERSION_MESSAGE = 'This crag cannot be saved because it has no version.';
const PERMISSION_MESSAGE = 'You do not have permission to edit this crag.';

interface DescriptionPageProps {
  description: DescriptionSection[];
  version?: number;
}

type SectionEditor =
  | { mode: 'add' }
  | { mode: 'edit'; index: number };

interface DescriptionBaseline {
  description: DescriptionSection[];
  version: number;
}

function editorKey(editor: SectionEditor | null): string {
  if (editor?.mode === 'edit') return `edit-${editor.index}`;
  if (editor?.mode === 'add') return 'add';
  return 'closed';
}

const DescriptionPage: React.FC<DescriptionPageProps> = ({
  description,
  version,
}) => {
  const { crag } = useCrag();
  const patchCrag = usePatchCrag(crag.id);
  const [editor, setEditor] = useState<SectionEditor | null>(null);
  const [baseline, setBaseline] = useState<DescriptionBaseline | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const canEdit = useCanEditCrag(crag);
  const pending = patchCrag.isPending;
  const editingSection = editor?.mode === 'edit'
    ? (baseline?.description ?? description)[editor.index]
    : undefined;

  const closeEditor = () => {
    if (pending) return;
    setEditor(null);
    setBaseline(null);
    setSaveError(null);
  };

  const openAdd = () => {
    if (!canEdit || pending) return;
    setActionError(null);
    setSaveError(null);
    setBaseline(version == null ? null : { description: description.slice(), version });
    setEditor({ mode: 'add' });
  };

  const openEdit = (index: number) => {
    if (!canEdit || pending) return;
    setActionError(null);
    setSaveError(null);
    setBaseline(version == null ? null : { description: description.slice(), version });
    setEditor({ mode: 'edit', index });
  };

  const handleSave = async (section: DescriptionSection) => {
    if (!canEditCrag(crag)) {
      setSaveError(PERMISSION_MESSAGE);
      return;
    }
    if (baseline == null) {
      setSaveError(MISSING_VERSION_MESSAGE);
      return;
    }
    if (editor == null || pending) return;

    const next =
      editor.mode === 'add'
        ? [...baseline.description, section]
        : baseline.description.map((item, index) => (index === editor.index ? section : item));

    setSaveError(null);
    try {
      await patchCrag.mutateAsync({ version: baseline.version, description: next });
      setEditor(null);
      setBaseline(null);
    } catch (error) {
      console.error('Failed to save description:', error);
      setSaveError(error instanceof Error ? error.message : 'Failed to save description');
    }
  };

  const handleRemove = async (index: number) => {
    const section = description[index];
    if (!section || pending) return;
    if (!canEditCrag(crag)) {
      setActionError(PERMISSION_MESSAGE);
      return;
    }
    const confirmed = await confirm({
      title: 'Remove section',
      message: `Remove the "${section.subheader}" section?`,
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!confirmed) return;
    if (version == null) {
      setActionError(MISSING_VERSION_MESSAGE);
      return;
    }

    setActionError(null);
    try {
      const next = description.filter((_, itemIndex) => itemIndex !== index);
      await patchCrag.mutateAsync({ version, description: next });
    } catch (error) {
      console.error('Failed to remove description section:', error);
      setActionError(
        error instanceof Error ? error.message : 'Failed to remove description section',
      );
    }
  };

  return (
    <div className="page">
      <div className="description-content">
        {actionError ? (
          <p className="description-action-error" role="alert">
            {actionError}
          </p>
        ) : null}
        {description.length > 0 ? (
          description.map((section, index) => (
            <div key={`${section.subheader}-${index}`} className="description-section">
              <div className="description-section-header">
                <h3>{section.subheader}</h3>
                {canEdit ? (
                  <div className="description-section-actions">
                    <Button
                      type="button"
                      iconOnly
                      size="sm"
                      variant="ghost"
                      aria-label={`Edit ${section.subheader}`}
                      disabled={pending}
                      onClick={() => openEdit(index)}
                    >
                      <MdEdit />
                    </Button>
                    <Button
                      type="button"
                      iconOnly
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove ${section.subheader}`}
                      disabled={pending}
                      onClick={() => void handleRemove(index)}
                    >
                      <MdDelete />
                    </Button>
                  </div>
                ) : null}
              </div>
              <div
                className="description-body"
                dangerouslySetInnerHTML={{ __html: paragraphsToHtml(section.paragraphs) }}
              />
            </div>
          ))
        ) : canEdit ? null : (
          <p>Loading description...</p>
        )}
        {canEdit ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="description-add"
            disabled={pending}
            onClick={openAdd}
          >
            Add section
          </Button>
        ) : null}
      </div>
      <DescriptionSectionModal
        key={editorKey(editor)}
        open={editor !== null}
        mode={editor?.mode ?? 'add'}
        initialName={editingSection?.subheader ?? ''}
        initialHtml={editingSection ? paragraphsToHtml(editingSection.paragraphs) : ''}
        saving={pending}
        error={saveError}
        onClose={closeEditor}
        onSave={(section) => void handleSave(section)}
      />
    </div>
  );
};

export default DescriptionPage;
