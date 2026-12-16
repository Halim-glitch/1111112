import { formatUsername, ROLE_LABEL_MAP, type MemberBreakdown } from '../lib/types';

export function HierarchyTree({
  members,
  rootId,
}: {
  members: MemberBreakdown[];
  rootId: string;
}) {
  const byParent = new Map<string, MemberBreakdown[]>();
  const rootNode = members.find((m) => m.id === rootId) ?? null;

  for (const m of members) {
    const pid = m.parent_id ?? 'ROOT';
    const list = byParent.get(pid) ?? [];
    list.push(m);
    byParent.set(pid, list);
  }

  const renderNode = (node: MemberBreakdown, depth = 0) => {
    const children = byParent.get(node.id) ?? [];
    return (
      <div key={node.id} style={{ marginLeft: depth > 0 ? 22 : 0, marginTop: 8 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            padding: '10px 14px',
            borderRadius: 'var(--radius-md)',
            background: depth === 0 ? 'rgba(0, 229, 255, 0.08)' : 'rgba(15, 23, 42, 0.72)',
            border: `1px solid ${depth === 0 ? 'rgba(0, 229, 255, 0.35)' : 'var(--border-glass)'}`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 200 }}>
            <span className={`pill ${node.role === 'owner' ? 'pill-purple' : 'pill-cyan'}`}>
              {ROLE_LABEL_MAP[node.role]}
            </span>
            <div>
              <div style={{ fontWeight: 700, fontSize: 13.5 }}>{node.full_name || formatUsername(node.email)}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{formatUsername(node.email)}</div>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 12, color: 'var(--text-secondary)' }}>
            <span>
              Quota: <strong style={{ color: 'var(--text-primary)' }}>{node.available_quota}</strong> / {node.quota_limit}
            </span>
            <span>
              Keys: <strong style={{ color: 'var(--cyan)' }}>{node.keys_generated}</strong> ({node.active_keys} active)
            </span>
            <span className={`pill ${node.is_active ? 'pill-ok' : 'pill-danger'}`}>
              {node.is_active ? 'Active' : 'Disabled'}
            </span>
          </div>
        </div>
        {children.map((c) => renderNode(c, depth + 1))}
      </div>
    );
  };

  if (!rootNode) {
    return <p style={{ color: 'var(--text-secondary)', fontSize: 13 }}>No hierarchy nodes found.</p>;
  }

  return <div>{renderNode(rootNode, 0)}</div>;
}
