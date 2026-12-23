import { environments } from '../../lib/environment';
import { Card, Status } from '../../ui';

export default function Environments() {
  return (
    <div className="stack">
      <Card flush>{environments.map(item => (
        <a key={item.name} className="row" href={item.url + '/neu/'} aria-current={item.current ? 'page' : undefined}>
          <span className="row-icon" aria-hidden="true">{item.short}</span>
          <span className="row-main"><span className="row-title">{item.name}</span><span className="row-meta">{item.hint}</span></span>
          {item.current && <span className="row-right"><Status tone="primary">Hier bist du</Status></span>}
        </a>
      ))}</Card>
      <p className="ko-muted">Was du in einer Testumgebung ausprobierst, verändert deine echte Buchhaltung nicht.</p>
    </div>
  );
}
