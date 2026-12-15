import { useQuery } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/apiError';
import { getCrag, patchCrag } from '../../api/client';
import { canEditCrag } from '../../api/permissions';
import { createAppQueryClient, queryKeys } from '../../api/queryClient';
import { CragContext } from '../../context/CragContext';
import { sampleCragData } from '../../test/fixtures/cragData';
import { chooseConfirm, withQueryClient } from '../../test/helpers';
import type { CragData, DescriptionSection } from '../../types';
import { paragraphsToHtml } from '../../utils/editors/descriptionHtml';
import DescriptionPage from './DescriptionPage';

vi.mock('../../api/permissions', () => ({
  canEditCrag: vi.fn(() => true),
}));

vi.mock('../../api/client', () => ({
  getCrag: vi.fn(),
  patchCrag: vi.fn(),
}));

vi.mock('../../components/ui/RichTextInput', () => ({
  default: ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string;
    onChange: (html: string) => void;
  }) => (
    <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));

const CRAG_ID = 'shulaveri';

const cragValue = {
  crag: { id: CRAG_ID, cragName: 'Shulaveri', published: true },
  getUrl: (url: string) => url,
};

const sections: DescriptionSection[] = [
  {
    subheader: 'Access',
    paragraphs: ['<strong>Park</strong> at the lot.', 'Walk ten minutes.'],
  },
  {
    subheader: 'Season',
    paragraphs: ['Best in autumn.'],
  },
];

function renderPage(description: DescriptionSection[] = sections, version?: number) {
  const client = createAppQueryClient();
  if (version != null) {
    client.setQueryData<CragData>(queryKeys.crag(CRAG_ID), {
      ...sampleCragData,
      description,
      version,
    });
  }
  render(
    withQueryClient(
      <CragContext.Provider value={cragValue}>
        <DescriptionPage description={description} version={version} />
      </CragContext.Provider>,
      client,
    ),
  );
  return client;
}

describe('DescriptionPage', () => {
  beforeEach(() => {
    vi.mocked(canEditCrag).mockReturnValue(true);
    vi.mocked(patchCrag).mockReset();
    vi.mocked(getCrag).mockReset();
  });

  it('renders every section and HTML paragraph', () => {
    renderPage(sections, 3);

    expect(screen.getByRole('heading', { name: 'Access' })).toBeInTheDocument();
    expect(screen.getByText('Park')).toBeInTheDocument();
    expect(screen.getByText('Walk ten minutes.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Season' })).toBeInTheDocument();
    expect(screen.getByText('Best in autumn.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Access' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add section' })).toBeInTheDocument();
  });

  it('shows a loading message when a visitor has no description', () => {
    vi.mocked(canEditCrag).mockReturnValue(false);
    renderPage([]);

    expect(screen.getByText('Loading description...')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add section' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Access' })).not.toBeInTheDocument();
  });

  it('hides edit controls when the user cannot manage the crag', () => {
    vi.mocked(canEditCrag).mockReturnValue(false);
    renderPage(sections, 3);

    expect(screen.queryByRole('button', { name: 'Edit Access' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Access' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add section' })).not.toBeInTheDocument();
  });

  it('opens an editor filled with the section name and HTML', () => {
    renderPage(sections, 3);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Access' }));

    const dialog = screen.getByRole('dialog', { name: 'Edit section' });
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Access');
    expect(within(dialog).getByRole('textbox', { name: 'Contents' })).toHaveValue(
      paragraphsToHtml(sections[0].paragraphs),
    );
  });

  it('saves an edited section through the API', async () => {
    vi.mocked(patchCrag).mockImplementation(async (_cragId, _version, patch) => ({
      description: patch.description,
      version: 4,
    }));
    const client = renderPage(sections, 3);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Access' }));

    const dialog = screen.getByRole('dialog', { name: 'Edit section' });
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Approach' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    const paragraphs = [paragraphsToHtml(sections[0].paragraphs)];
    const saved = [
      { subheader: 'Approach', paragraphs },
      sections[1],
    ];
    await waitFor(() => {
      expect(patchCrag).toHaveBeenCalledWith(CRAG_ID, 3, { description: saved });
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(client.getQueryData<CragData>(queryKeys.crag(CRAG_ID))).toMatchObject({
      version: 4,
      description: saved,
      sectors: sampleCragData.sectors,
    });
  });

  it('saves the description version from when the dialog opened', async () => {
    function ReloadableDescription() {
      const [current, setCurrent] = useState({ description: sections, version: 3 });
      return (
        <>
          <button
            type="button"
            onClick={() => setCurrent({
              version: 9,
              description: [
                { subheader: 'Remote access', paragraphs: ['Changed elsewhere.'] },
                sections[1],
              ],
            })}
          >
            Reload crag
          </button>
          <DescriptionPage description={current.description} version={current.version} />
        </>
      );
    }

    vi.mocked(patchCrag).mockImplementation(async (_cragId, _version, patch) => ({
      description: patch.description,
      version: 4,
    }));
    render(
      withQueryClient(
        <CragContext.Provider value={cragValue}>
          <ReloadableDescription />
        </CragContext.Provider>,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit Access' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit section' });
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Approach' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reload crag' }));

    expect(within(dialog).getByLabelText('Name')).toHaveValue('Approach');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(patchCrag).toHaveBeenCalledWith(CRAG_ID, 3, {
        description: [
          { subheader: 'Approach', paragraphs: [paragraphsToHtml(sections[0].paragraphs)] },
          sections[1],
        ],
      });
    });
  });

  it('saves again over a conflict without undoing the rest of the other change', async () => {
    function CachedDescription() {
      const { data } = useQuery<CragData>({
        queryKey: queryKeys.crag(CRAG_ID),
        queryFn: () => Promise.reject(new Error('Not fetched in this test')),
        enabled: false,
      });
      return data ? <DescriptionPage description={data.description} version={data.version} /> : null;
    }

    const gear: DescriptionSection = { subheader: 'Gear', paragraphs: ['Bring a 70 m rope.'] };
    // Someone else removed "Access" and changed "Gear" while this person renames "Season".
    const theirs: DescriptionSection[] = [sections[1], { ...gear, paragraphs: ['Bring an 80 m rope.'] }];
    vi.mocked(getCrag).mockResolvedValue({ ...sampleCragData, description: theirs, version: 5 });
    vi.mocked(patchCrag)
      .mockRejectedValueOnce(new ApiError('Updated elsewhere.', 409, 'request-1', 'version_conflict'))
      .mockImplementationOnce(async (_cragId, _version, patch) => ({
        description: patch.description,
        version: 6,
      }));
    const client = createAppQueryClient();
    client.setQueryData<CragData>(queryKeys.crag(CRAG_ID), {
      ...sampleCragData,
      description: [...sections, gear],
      version: 3,
    });
    render(
      withQueryClient(
        <CragContext.Provider value={cragValue}>
          <CachedDescription />
        </CragContext.Provider>,
        client,
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit Season' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit section' });
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Seasons' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Someone else changed the description while you were editing.',
    );
    expect(patchCrag).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    const seasons = { subheader: 'Seasons', paragraphs: [paragraphsToHtml(sections[1].paragraphs)] };
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(patchCrag).toHaveBeenCalledTimes(2);
    expect(patchCrag).toHaveBeenLastCalledWith(CRAG_ID, 5, { description: [seasons, theirs[1]] });
  });

  it('adds a section and keeps the dialog open when saving fails', async () => {
    const client = renderPage(sections, 3);
    fireEvent.click(screen.getByRole('button', { name: 'Add section' }));

    const dialog = screen.getByRole('dialog', { name: 'Add section' });
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'History' } });
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Contents' }), {
      target: { value: '<p>First ascent in 2025.</p>' },
    });
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeEnabled();

    vi.mocked(patchCrag).mockRejectedValue(new Error('version conflict'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('version conflict');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(client.getQueryData<CragData>(queryKeys.crag(CRAG_ID))).toMatchObject({
      version: 3,
      description: sections,
    });
  });

  it('does not save a block that exceeds the API limit', () => {
    renderPage(sections, 3);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Access' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit section' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Contents' }), {
      target: { value: 'a'.repeat(20_001) },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(within(dialog).getByRole('alert')).toHaveTextContent('20000 characters or fewer');
    expect(patchCrag).not.toHaveBeenCalled();
  });

  it('refuses to save when the guard returns false', () => {
    renderPage(sections, 3);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Access' }));
    vi.mocked(canEditCrag).mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByRole('alert')).toHaveTextContent('permission');
    expect(patchCrag).not.toHaveBeenCalled();
  });

  it('shows an error instead of saving when the crag has no version', () => {
    renderPage(sections, undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Access' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByRole('alert')).toHaveTextContent('no version');
    expect(patchCrag).not.toHaveBeenCalled();
  });

  it('removes a section after confirmation', async () => {
    vi.mocked(patchCrag).mockImplementation(async (_cragId, _version, patch) => ({
      description: patch.description,
      version: 4,
    }));
    const client = renderPage(sections, 3);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Access' }));
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    chooseConfirm('Remove section', 'Remove');

    await waitFor(() => {
      expect(patchCrag).toHaveBeenCalledWith(CRAG_ID, 3, { description: [sections[1]] });
    });
    expect(client.getQueryData<CragData>(queryKeys.crag(CRAG_ID))).toMatchObject({
      version: 4,
      description: [sections[1]],
      sectors: sampleCragData.sectors,
    });
  });

  it('leaves the description unchanged when removal is cancelled', () => {
    renderPage(sections, 3);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Season' }));
    expect(screen.getByRole('dialog', { name: 'Remove section' })).toHaveTextContent(
      'Remove the "Season" section?',
    );
    chooseConfirm('Remove section', 'Cancel');

    expect(patchCrag).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Season' })).toBeInTheDocument();
  });
});
