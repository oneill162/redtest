import { useState } from 'react';
import {
  Breadcrumbs, Button, IconButton, Menu, Modal, Popover, Row, Section, Sheet, Stack, StepList, Stepper, TabPanel, Tabs,
  Tooltip, confirm, toast, type Step,
} from '@/ui';

const STEPS: Step[] = [
  { id: '1', title: 'Crear la VLAN 10', state: 'done', detail: 'vlan 10 · name VENTAS' },
  { id: '2', title: 'Asignar Gi0/1 a la VLAN 10', state: 'current', detail: 'Entra al modo interface y usa switchport access vlan 10.' },
  { id: '3', title: 'Configurar el trunk hacia SW2', state: 'failed', detail: 'La native VLAN no coincide en ambos extremos.' },
  { id: '4', title: 'Verificar con ping', state: 'todo' },
];

export function NavigationSection() {
  const [tab, setTab] = useState('topologia');
  const [modal, setModal] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [panel, setPanel] = useState(false);
  const [last, setLast] = useState('');
  return (
    <Stack gap={6}>
      <Section title="Tabs y breadcrumbs" description="Las pestañas se desplazan en pantallas angostas y se mueven con las flechas.">
        <Breadcrumbs items={[{ label: 'Labs', to: 'labs' }, { label: 'Redes básicas', to: 'labs' }, { label: 'VLAN básico' }]} />
        <Tabs aria-label="Vistas del equipo" idBase="demo" value={tab} onValueChange={setTab} tabs={[
          { id: 'topologia', label: 'Topología', icon: 'Network' },
          { id: 'cli', label: 'CLI', icon: 'Terminal' },
          { id: 'interfaces', label: 'Interfaces', badge: 4 },
          { id: 'vlans', label: 'VLANs' },
          { id: 'rutas', label: 'Tabla de rutas' },
          { id: 'logs', label: 'Logs', badge: 'nuevo' },
          { id: 'ajustes', label: 'Ajustes del equipo' },
        ]} />
        <TabPanel idBase="demo" tab={tab} active>Contenido de la pestaña «{tab}».</TabPanel>
      </Section>

      <Section title="Pasos" description="StepList para guías con detalle; Stepper para progreso compacto.">
        <StepList steps={STEPS} showDetail="all" />
        <Stepper steps={STEPS} compact />
      </Section>

      <Section title="Overlays" description="Modal con focus trap, Sheet (bottom sheet en teléfono, panel lateral en PC), Popover, Tooltip, Menu y confirm().">
        <Row gap={2} wrap>
          <Button variant="secondary" onClick={() => setModal(true)}>Abrir Modal</Button>
          <Button variant="secondary" onClick={() => setSheet(true)}>Sheet modal</Button>
          <Button variant="secondary" onClick={() => setPanel((v) => !v)}>Sheet no modal</Button>
          <Button variant="danger" onClick={async () => { const ok = await confirm({ title: '¿Reiniciar el lab?', message: 'Se perderá la configuración actual de todos los equipos.', confirmLabel: 'Reiniciar', danger: true }); setLast(ok ? 'Confirmado' : 'Cancelado'); if (ok) toast.success('Lab reiniciado'); }}>confirm()</Button>
          {last && <span aria-live="polite">Resultado: {last}</span>}
        </Row>
        <Row gap={2} wrap>
          <Popover title="Default gateway" content="Es el router al que el equipo envía el tráfico que sale de su red."><Button variant="secondary" icon="Info">Popover</Button></Popover>
          <Tooltip content="Quitar equipo del canvas"><IconButton label="Quitar" icon="Trash2" tooltip={false} /></Tooltip>
          <Menu aria-label="Acciones del equipo" trigger={<Button variant="secondary" iconRight="ChevronDown">Menu</Button>} items={[
            { id: 'rename', label: 'Renombrar', icon: 'Pencil' },
            { id: 'dup', label: 'Duplicar', icon: 'Copy', hint: 'Ctrl+D' },
            { type: 'separator' },
            { id: 'del', label: 'Eliminar', icon: 'Trash2', danger: true },
          ]} onSelect={(id) => toast.info(`Elegiste: ${id}`)} />
        </Row>
      </Section>

      <Modal open={modal} onClose={() => setModal(false)} title="Agregar equipo" description="El foco queda dentro del diálogo hasta cerrarlo." footer={<><Button variant="ghost" onClick={() => setModal(false)}>Cancelar</Button><Button variant="primary" onClick={() => setModal(false)}>Agregar</Button></>}>
        <Stack gap={3}><p>Elige un tipo de equipo para colocarlo en el canvas.</p><Button variant="secondary" fullWidth>Switch</Button><Button variant="secondary" fullWidth>Router</Button></Stack>
      </Modal>
      <Sheet open={sheet} onClose={() => setSheet(false)} title="Detalle del puerto Gi0/1" snapPoints={[0.4, 0.9]}>
        <p>Arrastra el asa para cambiar la altura; deslízala hacia abajo para cerrar. En pantallas grandes es un panel lateral.</p>
      </Sheet>
      <Sheet open={panel} onClose={() => setPanel(false)} title="Inspector (no modal)" modal={false} snapPoints={[0.3, 0.6]}>
        <p>El contenido de atrás sigue usable mientras este panel está abierto.</p>
      </Sheet>
    </Stack>
  );
}
