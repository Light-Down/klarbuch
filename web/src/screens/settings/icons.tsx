import { Icon } from '../../shell/areas';
const paths = {
  sender: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 4-6 8-6s8 2 8 6',
  brands: 'M3 5h18v14H3zM3 7l9 6 9-6',
  outbox: 'M22 2 11 13M22 2l-7 20-4-9-9-4z',
  limits: 'M12 14l4-4M3.3 19a10 10 0 1 1 17.4 0',
  old: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M12 18v-6M9 15h6',
  bank: 'M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18',
  stripe: 'M2 5h20v14H2zM2 10h20',
  mail: 'M22 12h-6l-2 3h-4l-2-3H2M5.5 5 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-7z',
  contracts: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 15l2.5 2.5L16 12',
  online: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18',
  ki: 'M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z',
  backup: 'M21 8v13H3V8M1 3h22v5H1zM10 12h4',
  copy: 'M12 3v12m-5-5 5 5 5-5M4 21h16',
  look: 'M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z',
  environment: 'M3 3h18v7H3zM3 14h18v7H3zM7 6.5h.01M7 17.5h.01',
  assets: 'M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2',
  guide: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5'
};
export type IconName = keyof typeof paths;
export const SettingIcon = ({ name }: { name: IconName }) => <Icon><path d={paths[name]} /></Icon>;
