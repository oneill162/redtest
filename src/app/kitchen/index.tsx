import { useState } from 'react';
import { Page, TabPanel, Tabs, ThemeSelect } from '@/ui';
import type { FeatureProps } from '../routes';
import { ActionsSection } from './ActionsSection';
import { FeedbackSection } from './FeedbackSection';
import { NavigationSection } from './NavigationSection';
import { DomainSection } from './DomainSection';
import { HooksSection } from './HooksSection';

const TABS = [
  { id: 'actions', label: 'Acciones y campos', icon: 'Hand' },
  { id: 'feedback', label: 'Feedback y datos', icon: 'Activity' },
  { id: 'navigation', label: 'Navegación y overlays', icon: 'Layers' },
  { id: 'domain', label: 'Dominio', icon: 'BookOpen' },
  { id: 'hooks', label: 'Hooks', icon: 'Hand' },
] as const;
type TabId = (typeof TABS)[number]['id'];

/** Hidden route #/_ui: every component and hook of the kit with realistic content. */
export default function Kitchen(_props: FeatureProps) {
  const [tab, setTab] = useState<TabId>('actions');
  return (
    <Page title="UI kit" subtitle="Referencia viva de los componentes de RedLab." width="wide" actions={<ThemeSelect />}>
      <Tabs tabs={TABS.map((t) => ({ ...t }))} value={tab} onValueChange={setTab} aria-label="Secciones del UI kit" idBase="kit" />
      <TabPanel idBase="kit" tab={tab} active>
        {tab === 'actions' && <ActionsSection />}
        {tab === 'feedback' && <FeedbackSection />}
        {tab === 'navigation' && <NavigationSection />}
        {tab === 'domain' && <DomainSection />}
        {tab === 'hooks' && <HooksSection />}
      </TabPanel>
    </Page>
  );
}
