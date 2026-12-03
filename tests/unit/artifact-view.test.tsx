import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Dispatch, SetStateAction } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ArtifactView } from '@/components/file-preview/ArtifactView';

const mocks = vi.hoisted(() => {
  const gatewayStatusHandlers = new Set<(status: { state: string; gatewayReady?: boolean }) => void>();
  return {
    rpc: vi.fn(),
    trackLateStateUpdates: false,
    lateStateUpdates: 0,
    onGatewayStatus: vi.fn((handler: (status: { state: string; gatewayReady?: boolean }) => void) => {
      gatewayStatusHandlers.add(handler);
      return () => gatewayStatusHandlers.delete(handler);
    }),
    emitGatewayStatus: (status: { state: string; gatewayReady?: boolean }) => {
      for (const handler of gatewayStatusHandlers) handler(status);
    },
  };
});

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useState: <S,>(initial: S): [S, Dispatch<SetStateAction<S>>] => {
      const [value, setValue] = actual.useState<S>(initial);
      const trackedSetValue: Dispatch<SetStateAction<S>> = (action) => {
        if (mocks.trackLateStateUpdates) mocks.lateStateUpdates += 1;
        setValue(action);
      };
      return [value, trackedSetValue];
    },
  };
});

vi.mock('@/lib/host-api', () => ({
  hostApi: {
    gateway: { rpc: mocks.rpc },
    shell: { showItemInFolder: vi.fn() },
  },
}));

vi.mock('@/lib/host-events', () => ({
  hostEvents: { onGatewayStatus: mocks.onGatewayStatus },
}));

vi.mock('@/components/file-preview/FilePreviewBody', () => ({
  FilePreviewBody: () => <div data-testid="file-preview-body" />,
}));

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallback?: string | Record<string, unknown>) =>
        typeof fallback === 'string' ? fallback : '',
    }),
  };
});

const props = {
  artifacts: [],
  selectedArtifactId: null,
  onSelect: vi.fn(),
  onValidate: vi.fn(),
  generating: false,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function managedArtifact(artifactId: string) {
  return {
    artifactId,
    kind: 'research-table',
    sourcePath: `${artifactId}.json`,
    currentRevisionId: `${artifactId}-r1`,
    updatedAt: 1,
  };
}

function managedHistory(artifactId: string, path: string) {
  return {
    artifact: managedArtifact(artifactId),
    revisions: [{ revisionId: `${artifactId}-r1`, sequence: 1, sourceSha256: 'hash', status: 'committed', createdAt: 1 }],
    outputs: [{ outputId: `${artifactId}-out`, revisionId: `${artifactId}-r1`, format: 'xlsx', path, validationStatus: 'passed' }],
  };
}

describe('ArtifactView managed artifacts', () => {
  beforeEach(() => {
    mocks.rpc.mockReset();
    mocks.trackLateStateUpdates = false;
    mocks.lateStateUpdates = 0;
    mocks.onGatewayStatus.mockClear();
  });

  it('hides the optional section when the VerseConf RPC is not registered', async () => {
    const response = deferred<{ artifacts: ReturnType<typeof managedArtifact>[] }>();
    mocks.rpc.mockReturnValue(response.promise);

    render(<ArtifactView {...props} workspaceRoot="/workspace" />);

    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
    await act(async () => {
      response.reject(new Error('unknown method: verseconf.artifacts.list'));
      await response.promise.catch(() => undefined);
    });
    expect(screen.getByTestId('artifact-view')).toBeInTheDocument();
    expect(screen.queryByTestId('structured-artifacts-view')).not.toBeInTheDocument();
    expect(screen.queryByText('Structured artifacts are unavailable')).not.toBeInTheDocument();
  });

  it('rechecks plugin registration when the Gateway becomes ready after enablement', async () => {
    mocks.rpc
      .mockRejectedValueOnce(new Error('unknown method: verseconf.artifacts.list'))
      .mockResolvedValueOnce({ artifacts: [managedArtifact('reenabled')] });

    render(<ArtifactView {...props} workspaceRoot="/workspace" />);
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
    expect(screen.queryByTestId('structured-artifacts-view')).not.toBeInTheDocument();

    act(() => mocks.emitGatewayStatus({ state: 'running', gatewayReady: false }));
    expect(mocks.rpc).toHaveBeenCalledOnce();

    act(() => mocks.emitGatewayStatus({ state: 'running', gatewayReady: true }));
    expect(await screen.findByRole('button', { name: 'reenabled' })).toBeInTheDocument();
  });

  it('keeps the error visible when the registered VerseConf RPC fails', async () => {
    const response = deferred<{ artifacts: ReturnType<typeof managedArtifact>[] }>();
    mocks.rpc
      .mockReturnValueOnce(response.promise)
      .mockResolvedValueOnce({ artifacts: [managedArtifact('recovered')] });

    render(<ArtifactView {...props} workspaceRoot="/workspace" />);

    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
    await act(async () => {
      response.reject(new Error('database unavailable'));
      await response.promise.catch(() => undefined);
    });
    expect(await screen.findByTestId('structured-artifacts-view')).toBeInTheDocument();
    expect(screen.getByText('Structured artifacts are unavailable')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('button', { name: 'recovered' })).toBeInTheDocument();
    expect(screen.queryByText('Structured artifacts are unavailable')).not.toBeInTheDocument();
  });

  it('keeps the list visible and retries when the registered history RPC is unavailable', async () => {
    mocks.rpc
      .mockResolvedValueOnce({ artifacts: [managedArtifact('history-item')] })
      .mockRejectedValueOnce(new Error('unknown method: verseconf.artifacts.history'))
      .mockResolvedValueOnce(managedHistory('history-item', '/workspace/history-item.xlsx'));

    render(<ArtifactView {...props} workspaceRoot="/workspace" />);

    const item = await screen.findByRole('button', { name: 'history-item' });
    fireEvent.click(item);
    expect(await screen.findByText('Structured artifacts are unavailable')).toBeInTheDocument();
    expect(screen.getByTestId('structured-artifacts-view')).toBeInTheDocument();

    fireEvent.click(item);
    expect(await screen.findByText(/history-item\.xlsx/)).toBeInTheDocument();
    expect(screen.queryByText('Structured artifacts are unavailable')).not.toBeInTheDocument();
  });

  it('ignores list responses from earlier workspaces, including an A-to-B-to-A switch', async () => {
    const firstA = deferred<{ artifacts: ReturnType<typeof managedArtifact>[] }>();
    const b = deferred<{ artifacts: ReturnType<typeof managedArtifact>[] }>();
    const secondA = deferred<{ artifacts: ReturnType<typeof managedArtifact>[] }>();
    const requests = { '/A': [firstA, secondA], '/B': [b] };
    mocks.rpc.mockImplementation((_method: string, params: { workspaceDir: string }) => requests[params.workspaceDir as keyof typeof requests].shift()!.promise);

    const view = render(<ArtifactView {...props} workspaceRoot="/A" />);
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(1));
    view.rerender(<ArtifactView {...props} workspaceRoot="/B" />);
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(2));
    view.rerender(<ArtifactView {...props} workspaceRoot="/A" />);
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(3));

    await act(async () => {
      secondA.resolve({ artifacts: [managedArtifact('A-current')] });
      await secondA.promise;
    });
    expect(await screen.findByRole('button', { name: 'A-current' })).toBeInTheDocument();

    await act(async () => {
      firstA.resolve({ artifacts: [managedArtifact('A-old')] });
      b.reject(new Error('stale workspace error'));
      await Promise.allSettled([firstA.promise, b.promise]);
    });
    expect(screen.queryByRole('button', { name: 'A-old' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'B-old' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'A-current' })).toBeInTheDocument();
    expect(screen.queryByText('Structured artifacts are unavailable')).not.toBeInTheDocument();
  });

  it('shows only the history for the most recently selected artifact', async () => {
    const historyX = deferred<ReturnType<typeof managedHistory>>();
    const historyY = deferred<ReturnType<typeof managedHistory>>();
    mocks.rpc.mockImplementation((method: string, params: { artifactId?: string }) => {
      if (method === 'verseconf.artifacts.list') return Promise.resolve({ artifacts: [managedArtifact('X'), managedArtifact('Y')] });
      return params.artifactId === 'X' ? historyX.promise : historyY.promise;
    });

    render(<ArtifactView {...props} workspaceRoot="/workspace" />);
    fireEvent.click(await screen.findByRole('button', { name: 'X' }));
    fireEvent.click(screen.getByRole('button', { name: 'Y' }));

    await act(async () => {
      historyY.resolve(managedHistory('Y', '/workspace/Y.xlsx'));
      await historyY.promise;
    });
    expect(await screen.findByText(/Y\.xlsx/)).toBeInTheDocument();

    await act(async () => {
      historyX.reject(new Error('stale history error'));
      await historyX.promise.catch(() => undefined);
    });
    expect(screen.queryByText(/X\.xlsx/)).not.toBeInTheDocument();
    expect(screen.getByText(/Y\.xlsx/)).toBeInTheDocument();
    expect(screen.queryByText('Structured artifacts are unavailable')).not.toBeInTheDocument();
  });

  it('ignores history responses after the workspace changes', async () => {
    const listA = deferred<{ artifacts: ReturnType<typeof managedArtifact>[] }>();
    const listB = deferred<{ artifacts: ReturnType<typeof managedArtifact>[] }>();
    const historyA = deferred<ReturnType<typeof managedHistory>>();
    const historyB = deferred<ReturnType<typeof managedHistory>>();
    mocks.rpc.mockImplementation((method: string, params: { workspaceDir: string }) => {
      if (method === 'verseconf.artifacts.list') return params.workspaceDir === '/A' ? listA.promise : listB.promise;
      return params.workspaceDir === '/A' ? historyA.promise : historyB.promise;
    });

    const view = render(<ArtifactView {...props} workspaceRoot="/A" />);
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(1));
    await act(async () => {
      listA.resolve({ artifacts: [managedArtifact('A-item')] });
      await listA.promise;
    });
    fireEvent.click(await screen.findByRole('button', { name: 'A-item' }));

    view.rerender(<ArtifactView {...props} workspaceRoot="/B" />);
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(3));
    await act(async () => {
      historyA.resolve(managedHistory('A-item', '/A/A.xlsx'));
      await historyA.promise;
    });
    expect(screen.queryByText(/A\.xlsx/)).not.toBeInTheDocument();

    await act(async () => {
      listB.resolve({ artifacts: [managedArtifact('B-item')] });
      await listB.promise;
    });
    fireEvent.click(await screen.findByRole('button', { name: 'B-item' }));
    await act(async () => {
      historyB.resolve(managedHistory('B-item', '/B/B.xlsx'));
      await historyB.promise;
    });
    expect(await screen.findByText(/B\.xlsx/)).toBeInTheDocument();
  });

  it('ignores pending list responses after unmount', async () => {
    const response = deferred<{ artifacts: ReturnType<typeof managedArtifact>[] }>();
    mocks.rpc.mockReturnValue(response.promise);

    const view = render(<ArtifactView {...props} workspaceRoot="/workspace" />);
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
    view.unmount();

    mocks.trackLateStateUpdates = true;
    await act(async () => {
      response.resolve({ artifacts: [managedArtifact('late-list')] });
      await response.promise;
    });
    mocks.trackLateStateUpdates = false;

    expect(mocks.lateStateUpdates).toBe(0);
  });

  it('ignores pending history responses after unmount', async () => {
    const response = deferred<ReturnType<typeof managedHistory>>();
    mocks.rpc
      .mockResolvedValueOnce({ artifacts: [managedArtifact('pending-history')] })
      .mockReturnValueOnce(response.promise);

    const view = render(<ArtifactView {...props} workspaceRoot="/workspace" />);
    fireEvent.click(await screen.findByRole('button', { name: 'pending-history' }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(2));
    view.unmount();

    mocks.trackLateStateUpdates = true;
    await act(async () => {
      response.resolve(managedHistory('pending-history', '/workspace/late.xlsx'));
      await response.promise;
    });
    mocks.trackLateStateUpdates = false;

    expect(mocks.lateStateUpdates).toBe(0);
  });

  it('ignores pending list failures after unmount', async () => {
    const response = deferred<{ artifacts: ReturnType<typeof managedArtifact>[] }>();
    mocks.rpc.mockReturnValue(response.promise);

    const view = render(<ArtifactView {...props} workspaceRoot="/workspace" />);
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
    view.unmount();

    mocks.trackLateStateUpdates = true;
    await act(async () => {
      response.reject(new Error('late list failure'));
      await response.promise.catch(() => undefined);
    });
    mocks.trackLateStateUpdates = false;

    expect(mocks.lateStateUpdates).toBe(0);
  });

  it('ignores pending history failures after unmount', async () => {
    const response = deferred<ReturnType<typeof managedHistory>>();
    mocks.rpc
      .mockResolvedValueOnce({ artifacts: [managedArtifact('pending-history-failure')] })
      .mockReturnValueOnce(response.promise);

    const view = render(<ArtifactView {...props} workspaceRoot="/workspace" />);
    fireEvent.click(await screen.findByRole('button', { name: 'pending-history-failure' }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(2));
    view.unmount();

    mocks.trackLateStateUpdates = true;
    await act(async () => {
      response.reject(new Error('late history failure'));
      await response.promise.catch(() => undefined);
    });
    mocks.trackLateStateUpdates = false;

    expect(mocks.lateStateUpdates).toBe(0);
  });
});
