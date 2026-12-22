import { Empty, PageHead } from '../../ui';

export default function List(_: { query: URLSearchParams }) {
  return <><PageHead title="Rechnungen" /><Empty title="Dieser Bereich wird gerade umgezogen." /></>;
}
