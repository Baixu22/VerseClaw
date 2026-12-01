import type { ReactNode } from 'react';

export function KnowledgeGovernance({ children }: { children: ReactNode }) {
  return (
    <div className="knowledge-governance space-y-5" data-testid="knowledge-governance">
      {children}
    </div>
  );
}
