/** Free mode: choose a rack and a site, build anything, save / load / duplicate racks on the device. */
import { useState } from 'react';
import { Badge, Button, Card, EmptyState, Field, Modal, Page, RadioGroup, Row, SegmentedControl, Select, Stack, TextInput, confirm, toast, useLocalState } from '@/ui';
import { RACKS, createRack, getRack, sanitizeState, type RackState, type Site, type SiteVoltage } from './logic';
import { Bench } from './Bench';
import { BASE_PATH, type SavedRack } from './util';
import styles from './Rack.module.css';

interface FreeSession {
  name: string;
  site: Site;
  state: RackState;
}

const BREAKERS: Record<SiteVoltage, number[]> = { 120: [15, 20, 30], 208: [20, 30, 40], 230: [10, 16, 32] };

function buildSite(voltage: SiteVoltage, dual: boolean, amps: number): Site {
  return { voltage, feeds: dual ? [{ id: 'A', breakerAmps: amps }, { id: 'B', breakerAmps: amps }] : [{ id: 'A', breakerAmps: amps }] };
}

function Setup({ onCreate }: { onCreate: (s: FreeSession) => void }) {
  const [rackId, setRackId] = useState<string>('rack-24u');
  const [voltage, setVoltage] = useState<SiteVoltage>(230);
  const [dual, setDual] = useState('A');
  const [amps, setAmps] = useState<number>(16);
  const [name, setName] = useState('Mi rack');
  const options = BREAKERS[voltage];
  const ampsOk = options.includes(amps) ? amps : options[1];
  return (
    <Page title="Libre: nuevo rack" subtitle="Elige el rack y la instalación eléctrica del sitio. Después arma lo que quieras: la plataforma te avisa de cada problema." back={{ to: BASE_PATH, label: 'Montaje de rack' }}>
      <Stack gap={5}>
        <Field label="Nombre">
          <TextInput value={name} onValueChange={setName} />
        </Field>
        <Field label="Rack">
          <RadioGroup variant="card" value={rackId} onValueChange={setRackId} options={RACKS.map((r) => ({ value: r.id, label: r.name, description: `${r.description} ${r.heightU}U, capacidad ${r.weightCapacityKg} kg.` }))} />
        </Field>
        <Field label="Voltaje del sitio" hint="120 V (Norteamérica), 208 V (trifásico 120/208 V línea a línea) o 230 V (Europa y resto del mundo).">
          <SegmentedControl aria-label="Voltaje" value={String(voltage)} onValueChange={(v) => setVoltage(Number(v) as SiteVoltage)} options={[{ value: '120', label: '120 V' }, { value: '208', label: '208 V' }, { value: '230', label: '230 V' }]} />
        </Field>
        <Field label="Alimentación" hint="Con feeds A y B tienes dos rutas eléctricas independientes (redundancia).">
          <SegmentedControl aria-label="Feeds" value={dual} onValueChange={setDual} options={[{ value: 'A', label: 'Un feed (A)' }, { value: 'AB', label: 'Dos feeds (A y B)' }]} />
        </Field>
        <Field label="Breaker de cada feed">
          <Select value={String(ampsOk)} onValueChange={(v) => setAmps(Number(v))} options={options.map((a) => ({ value: String(a), label: `${a} A` }))} />
        </Field>
        <Button
          variant="primary"
          icon="Plus"
          onClick={() => onCreate({ name: name.trim() || 'Mi rack', site: buildSite(voltage, dual === 'AB', ampsOk), state: createRack(rackId) })}
        >
          Crear rack
        </Button>
      </Stack>
    </Page>
  );
}

function SavesModal({ open, onClose, session, saves, setSaves, onLoad }: { open: boolean; onClose: () => void; session: FreeSession; saves: SavedRack[]; setSaves: (s: SavedRack[]) => void; onLoad: (s: SavedRack) => void }) {
  const [name, setName] = useState('');
  const mk = (n: string, site: Site, state: RackState): SavedRack => ({ id: `s${Date.now().toString(36)}${Math.floor(saves.length)}`, name: n, savedAt: Date.now(), site, state });
  return (
    <Modal open={open} onClose={onClose} title="Guardar y cargar racks" size="md" description="Los racks se guardan en este dispositivo. El rack en el que trabajas se guarda solo.">
      <Stack gap={4}>
        <Row gap={2} wrap>
          <div className={styles.grow}>
            <TextInput value={name} onValueChange={setName} placeholder={session.name} aria-label="Nombre del guardado" />
          </div>
          <Button
            variant="primary"
            icon="Save"
            onClick={() => {
              setSaves([mk(name.trim() || session.name, session.site, session.state), ...saves]);
              setName('');
              toast.success('Rack guardado');
            }}
          >
            Guardar copia
          </Button>
        </Row>
        {saves.length === 0 ? (
          <EmptyState icon="FolderOpen" title="Aún no hay racks guardados" description="Guarda una copia para volver a ella o para probar otra idea sin perder esta." />
        ) : (
          <ul className={styles.saves}>
            {saves.map((s) => (
              <li key={s.id}>
                <Card
                  title={s.name}
                  description={`${getRack(s.state.rackId)?.name ?? s.state.rackId} · ${s.state.placements.length} equipos · ${s.site.voltage} V ${s.site.feeds.length === 2 ? 'A/B' : 'A'} · ${new Date(s.savedAt).toLocaleString('es')}`}
                  padding="sm"
                >
                  <Row gap={2} wrap>
                    <Button size="sm" variant="primary" icon="FolderOpen" onClick={() => onLoad(s)}>
                      Cargar
                    </Button>
                    <Button size="sm" variant="secondary" icon="Copy" onClick={() => setSaves([mk(`${s.name} (copia)`, s.site, s.state), ...saves])}>
                      Duplicar
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      icon="Trash2"
                      onClick={async () => {
                        if (await confirm({ title: 'Eliminar guardado', message: `Se borra "${s.name}" de este dispositivo.`, confirmLabel: 'Eliminar', danger: true })) setSaves(saves.filter((x) => x.id !== s.id));
                      }}
                    >
                      Eliminar
                    </Button>
                  </Row>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </Stack>
    </Modal>
  );
}

export function FreeScreen() {
  const [session, setSession] = useLocalState<FreeSession | null>('rack:free:current', null);
  const [saves, setSaves] = useLocalState<SavedRack[]>('rack:free:saves', []);
  const [savesOpen, setSavesOpen] = useState(false);

  if (!session || !session.state || !getRack(session.state.rackId)) return <Setup onCreate={setSession} />;

  return (
    <>
      <Bench
        title={session.name}
        subtitle={<Badge tone="neutral">{`${session.site.voltage} V · ${session.site.feeds.length === 2 ? 'A/B' : 'feed A'}`}</Badge>}
        site={session.site}
        state={sanitizeState(session.state)}
        onChange={(state) => setSession({ ...session, state })}
        stock={null}
        menuItems={[
          { id: 'saves', label: 'Guardar y cargar…', icon: 'Save' },
          { id: 'clear', label: 'Vaciar el rack', icon: 'RotateCcw', danger: true },
          { id: 'new', label: 'Nuevo rack…', icon: 'Plus' },
        ]}
        onMenu={async (id) => {
          if (id === 'saves') setSavesOpen(true);
          if (id === 'clear' && (await confirm({ title: 'Vaciar el rack', message: 'Se quitan todos los equipos y cables. Guarda una copia antes si quieres conservarlo.', confirmLabel: 'Vaciar', danger: true }))) {
            setSession({ ...session, state: createRack(session.state.rackId) });
          }
          if (id === 'new' && (await confirm({ title: 'Crear otro rack', message: 'El rack actual se descarta (guarda una copia antes si lo necesitas).', confirmLabel: 'Continuar' }))) setSession(null);
        }}
      />
      <SavesModal
        open={savesOpen}
        onClose={() => setSavesOpen(false)}
        session={session}
        saves={saves}
        setSaves={setSaves}
        onLoad={async (s) => {
          if (session.state.placements.length === 0 || (await confirm({ title: 'Cargar este rack', message: 'Reemplaza el rack actual. Si no lo guardaste, se pierde.', confirmLabel: 'Cargar' }))) {
            setSession({ name: s.name, site: s.site, state: sanitizeState(s.state) });
            setSavesOpen(false);
          }
        }}
      />
    </>
  );
}
