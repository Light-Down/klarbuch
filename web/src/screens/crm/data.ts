// Daten und Änderungen, die alle drei CRM-Bildschirme brauchen.
import { useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, useAction, useApi } from '../../api/client.ts';
import { confirm } from '../../ui';
import type { Crm, Project } from './crm.ts';

/** Ein Weg für alle CRM-Bildschirme. Neue Anfragen erscheinen ohne Neuladen; im Hintergrund wird nicht abgefragt. */
export const useCrm = () => useApi<Crm>('local/crm', { refetchInterval: 15_000 });

type Changes = Partial<Pick<Project, 'stage' | 'nextDate' | 'nextStep'>>;
/** Speichert Status und Wiedervorlage, changes nur mit den geänderten Feldern. note legt vorher eine Notiz im Verlauf ab. */
export function useSaveProject(success: string) {
  const client = useQueryClient(), noted = useRef('');
  return useAction(async (project: Project, changes: Changes, note?: string) => {
    // Klappt danach das Speichern nicht, legt der nächste Versuch die Notiz nicht noch einmal an.
    const mark = project.id + ' ' + note;
    if (note && noted.current !== mark) { await api('local/crm/notes', { body: { projectId: project.id, text: note } }); noted.current = mark; }
    // Der Server ersetzt immer alle drei Felder. Deshalb zählt für die übrigen der Stand von jetzt, nicht der vom Öffnen.
    const { stage, nextDate, nextStep } = (await api<Crm>('local/crm')).projects.find(item => item.id === project.id) ?? project;
    const saved = await api<Project>('local/crm/project', { body: { projectId: project.id, stage, nextDate: nextDate ?? '', nextStep: nextStep ?? '', ...changes } });
    noted.current = '';
    return saved;
  }, {
    success,
    onDone: saved => client.setQueryData<Crm>(['local/crm'], crm => crm && { ...crm, projects: crm.projects.map(project => project.id === saved.id ? saved : project) })
  });
}

/** Nach dem Antworten auf eine neue Anfrage fragen, ob sie jetzt „In Kontakt“ ist. */
export function useAnswered() {
  const save = useSaveProject('Status ist jetzt „In Kontakt“.');
  return async (project: Project) => {
    if (project.stage !== 'new') return;
    if (await confirm({ title: 'Hast du geantwortet?', text: project.name + ' steht dann auf „In Kontakt“.', action: 'Ja, beantwortet', cancel: 'Noch nicht' })) await save.run(project, { stage: 'contacted' });
  };
}
