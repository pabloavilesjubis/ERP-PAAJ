import type { ReactNode } from 'react';

interface Props {
  title: string;
  description?: string;
  actions?: ReactNode;
}

/** Encabezado de página «Ledger»: contexto arriba, título grande, acciones a la derecha. */
export function SectionHeader({ title, description, actions }: Props) {
  return (
    <div className="page-head">
      <div className="page-head-text">
        {description && <div className="page-eyebrow">{description}</div>}
        <h1 className="page-title">{title}</h1>
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}
