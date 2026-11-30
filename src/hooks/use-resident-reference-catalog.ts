import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type {
  DraftReference,
  ResidentAgentEntry,
  ResidentChannelEntry,
  ResidentCronEntry,
  ResidentEntityCatalog,
  ResidentMcpEntry,
  ResidentPanelId,
  ResidentSourceSetEntry,
  ResidentTaskEntry,
} from '@/lib/composer-references';
import { RESIDENT_PANEL_IDS } from '@/lib/composer-references';
import { hostApi, type KnowledgeSourceSet } from '@/lib/host-api';
import { useAgentsStore } from '@/stores/agents';
import { useArtifactPanel } from '@/stores/artifact-panel';
import { useChannelsStore } from '@/stores/channels';
import { useChatStore } from '@/stores/chat';
import { useCronStore } from '@/stores/cron';
import { useMcpStore } from '@/stores/mcp';

export function useResidentReferenceCatalog(options?: {
  onSelectTaskNode?: (nodeId: string) => void;
  workspaceId?: string | null;
}) {
  const navigate = useNavigate();
  const openWorkspacePanel = useArtifactPanel((state) => state.openWorkspacePanel);
  const taskSnapshot = useChatStore((state) => state.taskLedgerSnapshot);
  const agents = useAgentsStore((state) => state.agents);
  const mcpServers = useMcpStore((state) => state.servers);
  const cronJobs = useCronStore((state) => state.jobs);
  const channels = useChannelsStore((state) => state.channels);
  const [sourceSets, setSourceSets] = useState<KnowledgeSourceSet[]>([]);
  const workspaceId = options?.workspaceId;

  useEffect(() => {
    if (typeof hostApi.knowledge?.listSourceSets !== 'function') return;
    let active = true;
    void hostApi.knowledge.listSourceSets().then((result) => {
      if (!active || !result.success) return;
      setSourceSets(result.sourceSets.filter((set) =>
        !set.metadata?.workspaceId || set.metadata.workspaceId === workspaceId,
      ));
    }).catch(() => {
      if (active) setSourceSets([]);
    });
    return () => { active = false; };
  }, [workspaceId]);

  const catalog = useMemo<ResidentEntityCatalog>(() => {
    const taskMap = new Map<string, ResidentTaskEntry>();
    for (const node of taskSnapshot?.nodes ?? []) {
      if (!node?.id) continue;
      const entry: ResidentTaskEntry = {
        id: node.id,
        title: node.title || node.id,
        status: node.status,
      };
      taskMap.set(node.id, entry);
      taskMap.set(node.id.toLowerCase(), entry);
    }

    const agentMap = new Map<string, ResidentAgentEntry>();
    for (const agent of agents ?? []) {
      if (!agent?.id) continue;
      const entry: ResidentAgentEntry = {
        id: agent.id,
        name: agent.name || agent.id,
        modelDisplay: agent.modelDisplay,
        isDefault: agent.isDefault,
      };
      agentMap.set(agent.id, entry);
      agentMap.set(agent.id.toLowerCase(), entry);
    }

    const mcpMap = new Map<string, ResidentMcpEntry>();
    for (const server of mcpServers ?? []) {
      if (!server?.id) continue;
      const entry: ResidentMcpEntry = {
        id: server.id,
        name: server.name || server.id,
        runtimeStatus: server.runtimeStatus,
        enabled: server.enabled,
        toolCount: server.toolCount,
      };
      mcpMap.set(server.id, entry);
      mcpMap.set(server.id.toLowerCase(), entry);
    }

    const cronMap = new Map<string, ResidentCronEntry>();
    for (const job of cronJobs ?? []) {
      if (!job?.id) continue;
      const rawJob = job as unknown as {
        id: string;
        name?: string;
        enabled?: boolean;
        schedule?: string | { expr?: string; kind?: string };
        lastRun?: { success?: boolean };
      };
      const scheduleLabel = typeof rawJob.schedule === 'string'
        ? rawJob.schedule
        : rawJob.schedule?.expr;
      const entry: ResidentCronEntry = {
        id: rawJob.id,
        name: rawJob.name || rawJob.id,
        enabled: rawJob.enabled,
        scheduleLabel,
        lastOk: rawJob.lastRun?.success,
      };
      cronMap.set(rawJob.id, entry);
      cronMap.set(rawJob.id.toLowerCase(), entry);
    }

    const channelMap = new Map<string, ResidentChannelEntry>();
    for (const channel of channels ?? []) {
      if (!channel?.id) continue;
      const entry: ResidentChannelEntry = {
        id: channel.id,
        name: channel.name || channel.id,
        type: channel.type,
        status: channel.status,
      };
      channelMap.set(channel.id, entry);
      channelMap.set(channel.id.toLowerCase(), entry);
    }

    const sourceSetMap = new Map<string, ResidentSourceSetEntry>();
    for (const sourceSet of sourceSets) {
      if (!sourceSet.id) continue;
      const entry = {
        id: sourceSet.id,
        title: sourceSet.title || sourceSet.id,
        count: sourceSet.sourceRefs.length,
      };
      sourceSetMap.set(sourceSet.id, entry);
      sourceSetMap.set(sourceSet.id.toLowerCase(), entry);
    }

    return {
      tasks: taskMap,
      agents: agentMap,
      mcpServers: mcpMap,
      cronJobs: cronMap,
      channels: channelMap,
      sourceSets: sourceSetMap,
    };
  }, [agents, channels, cronJobs, mcpServers, sourceSets, taskSnapshot]);

  const selectTask = options?.onSelectTaskNode;

  const openResident = useCallback(
    (reference: DraftReference) => {
      switch (reference.kind) {
        case 'route':
          navigate(reference.target);
          return;
        case 'panel': {
          const panel = reference.target as ResidentPanelId;
          if ((RESIDENT_PANEL_IDS as readonly string[]).includes(panel)) {
            openWorkspacePanel({ panel });
          }
          return;
        }
        case 'task':
          if (selectTask && catalog.tasks?.has(reference.target)) {
            selectTask(reference.target);
          } else {
            navigate('/task-ledger');
          }
          return;
        case 'agent':
          if (reference.target === 'knowledge-bot') {
            navigate('/?knowledge=ask');
          } else {
            navigate('/settings/agents');
          }
          return;
        case 'knowledge':
          navigate('/knowledge');
          return;
        case 'mcp':
          navigate('/settings/capabilities');
          return;
        case 'cron':
          navigate('/cron');
          return;
        case 'channel':
          navigate('/settings/channels');
          return;
        default:
          return;
      }
    },
    [catalog.tasks, navigate, openWorkspacePanel, selectTask],
  );

  return { catalog, openResident };
}
