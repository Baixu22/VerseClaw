import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LayoutGrid, List } from 'lucide-react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { KnowledgeSegmented } from '@/pages/Knowledge/components/KnowledgeSegmented';
import { KnowledgeTextMenu, type KnowledgeTextMenuOption } from '@/pages/Knowledge/components/KnowledgeTextMenu';

afterEach(() => { cleanup(); });

describe('KnowledgeSegmented', () => {
  it('marks the selected icon item with aria-pressed and reports changes', () => {
    const onChange = vi.fn();
    render(
      <TooltipProvider>
        <KnowledgeSegmented
          aria-label="View mode"
          value="grid"
          onChange={onChange}
          options={[
            { value: 'grid', label: 'Grid', icon: LayoutGrid, 'data-testid': 'segmented-grid' },
            { value: 'list', label: 'List', icon: List, 'data-testid': 'segmented-list' },
          ]}
        />
      </TooltipProvider>,
    );

    expect(screen.getByRole('group', { name: 'View mode' })).toBeInTheDocument();
    expect(screen.getByTestId('segmented-grid')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('segmented-list')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'List' })).toBe(screen.getByTestId('segmented-list'));

    fireEvent.click(screen.getByTestId('segmented-list'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('list');
  });

  it('renders label items with counts', () => {
    const onChange = vi.fn();
    render(
      <KnowledgeSegmented
        variant="label"
        aria-label="Filter"
        value="all"
        onChange={onChange}
        options={[
          { value: 'all', label: 'All', count: 12, 'data-testid': 'filter-all' },
          { value: 'inbox', label: 'Inbox', count: 3, 'data-testid': 'filter-inbox' },
        ]}
      />,
    );

    expect(screen.getByTestId('filter-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('filter-inbox')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('filter-inbox')).toHaveTextContent('Inbox3');

    fireEvent.click(screen.getByTestId('filter-inbox'));
    expect(onChange).toHaveBeenCalledWith('inbox');
  });
});

describe('KnowledgeTextMenu', () => {
  const options: KnowledgeTextMenuOption<'mine' | 'all'>[] = [
    { value: 'mine', label: 'Created by me', 'data-testid': 'scope-mine' },
    { value: 'all', label: 'All', 'data-testid': 'scope-all' },
  ];

  it('shows the selected label, checks the selected item and reports a new selection', async () => {
    const onChange = vi.fn();
    render(<KnowledgeTextMenu value="mine" options={options} onChange={onChange} data-testid="scope" />);

    const trigger = screen.getByTestId('scope');
    expect(trigger).toHaveTextContent('Created by me');

    fireEvent.pointerDown(trigger);
    await waitFor(() => expect(screen.getByTestId('scope-all')).toBeInTheDocument());
    expect(screen.getByTestId('scope-mine').querySelector('svg')).not.toBeNull();
    expect(screen.getByTestId('scope-all').querySelector('svg')).toBeNull();

    fireEvent.click(screen.getByTestId('scope-all'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('all');
  });
});
