import { useEffect, useRef } from 'react';
import { environments } from '../lib/environment';

export function EnvironmentPicker() {
  const box = useRef<HTMLDetailsElement>(null), current = environments.find(item => item.current) ?? environments[0]!;
  useEffect(() => {
    const close = (event: Event) => {
      const details = box.current;
      if (!details?.open) return;
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !details.contains(event.target as Node)) details.open = false;
    };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, []);
  return (
    <details className="environment" ref={box}>
      <summary aria-label={'Umgebung wechseln: ' + current.name}>
        <span className="environment-short">{current.short}</span>
        <span className="environment-name">{current.name}</span>
      </summary>
      <nav aria-label="Umgebung">
        {environments.map(item => <a key={item.name} href={item.url + '/neu/'} aria-current={item.current ? 'page' : undefined}><strong>{item.name}</strong><small>{item.hint}</small></a>)}
      </nav>
    </details>
  );
}
