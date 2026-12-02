import { useMemo, useState } from 'react';
import { Hash, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { KNOWLEDGE_TYPES, TYPE_ICONS } from '../knowledge-model';
import { useKnowledgeWorkspace } from '../use-knowledge-workspace';
import { KnowledgeTextMenu } from './KnowledgeTextMenu';
import { splitEditorTags } from './knowledge-rail-styles';

/**
 * Compact Obsidian/Craft-inspired metadata pills above the document H1:
 * a quiet type menu pill plus inline #tag chips and a minimal '+ tag' input,
 * so metadata never slices between the document title and opening paragraph.
 */
export function KnowledgeEditorProperties({ editable }: { editable: boolean }) {
  const { t, editorType, setEditorType, editorTags, setEditorTags } = useKnowledgeWorkspace();
  const tags = useMemo(() => splitEditorTags(editorTags), [editorTags]);
  const [pending, setPending] = useState('');
  const typeLabel = t(`types.${editorType}`);
  const TypeIcon = TYPE_ICONS[editorType];

  const commit = (raw: string) => {
    const next = [...tags];
    for (const tag of splitEditorTags(raw)) if (!next.includes(tag)) next.push(tag);
    if (next.length !== tags.length) setEditorTags(next.join(', '));
  };
  const removeTag = (tag: string) => setEditorTags(tags.filter((item) => item !== tag).join(', '));
  const onPendingChange = (value: string) => {
    const parts = value.split(/[,，]/u);
    if (parts.length > 1) {
      commit(parts.slice(0, -1).join(','));
      setPending(parts[parts.length - 1]);
    } else {
      setPending(value);
    }
  };

  return (
    <div
      className="flex min-h-7 flex-wrap items-center gap-1.5 text-xs text-muted-foreground"
      data-testid="knowledge-editor-properties"
    >
      <div className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-black/[0.045] pl-2 pr-1 text-foreground/80 dark:bg-white/[0.07]">
        <TypeIcon className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
        {editable ? (
          <KnowledgeTextMenu
            value={editorType}
            options={KNOWLEDGE_TYPES.map((type) => ({
              value: type,
              label: t(`types.${type}`),
              'data-testid': `knowledge-editor-type-${type}`,
            }))}
            onChange={setEditorType}
            aria-label={`${t('draft.typeLabel')}: ${typeLabel}`}
            data-testid="knowledge-editor-type"
            className="h-6 rounded-full px-1 text-xs font-normal text-foreground/85 hover:bg-transparent"
          />
        ) : (
          <span className="inline-flex h-6 items-center px-1 text-xs text-foreground/85">{typeLabel}</span>
        )}
      </div>

      {tags.map((tag) => (
        <span
          key={tag}
          className={cn(
            'inline-flex h-6 max-w-44 items-center gap-0.5 rounded-full bg-black/[0.045] text-xs text-foreground/80 dark:bg-white/[0.07]',
            editable ? 'pl-2 pr-1' : 'px-2',
          )}
        >
          <Hash className="h-2.5 w-2.5 shrink-0 text-muted-foreground/75" aria-hidden="true" />
          <span className="min-w-0 truncate">{tag}</span>
          {editable ? (
            <button
              type="button"
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-black/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring dark:hover:bg-white/10 motion-reduce:transition-none"
              onClick={() => removeTag(tag)}
              aria-label={t('workspace.removeTag', { tag })}
            >
              <X className="h-2.5 w-2.5" />
            </button>
          ) : null}
        </span>
      ))}

      {editable ? (
        <input
          value={pending}
          onChange={(event) => onPendingChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              commit(pending);
              setPending('');
            } else if (event.key === 'Backspace' && !pending && tags.length > 0) {
              removeTag(tags[tags.length - 1]);
            }
          }}
          onBlur={() => {
            commit(pending);
            setPending('');
          }}
          placeholder={`+ ${t('workspace.addTag')}`}
          aria-label={t('draft.tagsLabel')}
          className="h-6 w-20 rounded-full bg-transparent px-2 text-xs text-foreground outline-none transition-[width,background-color] duration-150 placeholder:text-muted-foreground/65 hover:bg-black/[0.03] focus:w-36 focus:bg-black/[0.04] dark:hover:bg-white/[0.04] dark:focus:bg-white/[0.06] motion-reduce:transition-none"
          data-testid="knowledge-editor-tags"
        />
      ) : null}
    </div>
  );
}
