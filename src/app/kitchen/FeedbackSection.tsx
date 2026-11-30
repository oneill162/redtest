import { useState } from 'react';
import {
  Badge, Button, Callout, DataTable, EmptyState, Grid, KeyValue, Meter, ProgressBar, ProgressRing, Row, Section, Skeleton,
  Sparkline, Spinner, Stack, Stat, StatusDot, Tag, toast,
} from '@/ui';

interface Iface { name: string; vlan: number; status: 'up' | 'down' | 'warn' | 'off'; speed: string; mac: string }
const IFACES: Iface[] = [
  { name: 'Gi0/1', vlan: 10, status: 'up', speed: '1 Gbps', mac: '00:1A:2B:3C:4D:01' },
  { name: 'Gi0/2', vlan: 10, status: 'warn', speed: '100 Mbps', mac: '00:1A:2B:3C:4D:02' },
  { name: 'Gi0/3', vlan: 20, status: 'down', speed: '—', mac: '00:1A:2B:3C:4D:03' },
  { name: 'Gi0/24', vlan: 1, status: 'off', speed: '—', mac: '00:1A:2B:3C:4D:18' },
];
const LATENCY = [12, 14, 13, 18, 22, 19, 16, 48, 31, 20, 17, 15, 14, 13];

export function FeedbackSection() {
  const [emptyDemo, setEmptyDemo] = useState(false);
  return (
    <Stack gap={6}>
      <Section title="Estados y etiquetas">
        <Row gap={2} wrap>
          <Badge>Neutral</Badge><Badge tone="primary">Primary</Badge><Badge tone="success" icon="Check">Aprobado</Badge>
          <Badge tone="warning">Pendiente</Badge><Badge tone="danger">Falló</Badge><Badge tone="info" variant="solid">Info</Badge>
          <Tag onRemove={() => undefined}>VLAN 10</Tag>
        </Row>
        <Row gap={4} wrap>
          <StatusDot status="up" /><StatusDot status="down" /><StatusDot status="warn" label="Degradado" /><StatusDot status="off" /><StatusDot status="up" pulse />
        </Row>
      </Section>

      <Section title="Progreso y medidores">
        <Grid min="sm">
          <ProgressBar value={65} label="Lab VLAN básico" showValue />
          <Row gap={4}><ProgressRing value={72} size={64} label="Progreso del módulo Switching" /><Meter value={82} label="CPU" unit="%" warnAt={75} dangerAt={90} /></Row>
          <Meter value={35} label="Uso de disco /var" unit="%" warnAt={75} dangerAt={90} />
          <Stack gap={2}><Skeleton width="60%" /><Skeleton lines={2} /><Row gap={2}><Spinner size="sm" /><span>Cargando…</span></Row></Stack>
        </Grid>
      </Section>

      <Section title="Stat y Sparkline">
        <Grid min="sm">
          <Stat label="Latencia" value={20} unit="ms" delta={{ value: '+4 ms', direction: 'up', tone: 'danger', label: 'vs. hace 5 min' }} icon="Timer" chart={<Sparkline data={LATENCY} aria-label="Latencia de los últimos 14 pings: entre 12 y 48 ms" showLast />} />
          <Stat label="Uptime" value="99,95" unit="%" delta={{ value: '0 %', direction: 'flat' }} icon="Clock" />
          <Stat label="Paquetes perdidos" value="0,2" unit="%" delta={{ value: '−0,1 %', direction: 'down', tone: 'success' }} />
        </Grid>
      </Section>

      <Section title="Callouts">
        <Stack gap={3}>
          <Callout tone="info" title="Dato">El comando <code>show vlan brief</code> lista las VLAN del switch.</Callout>
          <Callout tone="tip" title="Truco">Usa <code>?</code> para ver los comandos disponibles.</Callout>
          <Callout tone="warning" title="Cuidado">Cambiar la native VLAN en un solo extremo rompe el trunk.</Callout>
          <Callout tone="danger" title="Peligro">Borrar la startup-config reinicia el equipo de fábrica.</Callout>
          <Callout tone="success" title="Listo">El ping llegó al default gateway.</Callout>
        </Stack>
      </Section>

      <Section title="Toasts" description="Se llaman desde cualquier lugar; el ToastHost vive en el shell.">
        <Row gap={2} wrap>
          <Button variant="secondary" onClick={() => toast.success('Configuración guardada')}>Success</Button>
          <Button variant="secondary" onClick={() => toast.error('No se pudo conectar con SW2')}>Error</Button>
          <Button variant="secondary" onClick={() => toast.info('Nuevo incidente disponible')}>Info</Button>
        </Row>
      </Section>

      <Section title="DataTable" description="Tabla ordenable; en pantallas angostas cada fila es una tarjeta.">
        <DataTable<Iface>
          caption="Interfaces de SW1"
          showCaption
          rows={IFACES}
          rowKey={(r) => r.name}
          defaultSort={{ column: 'name', direction: 'asc' }}
          columns={[
            { id: 'name', header: 'Interfaz', sortable: true, mono: true, stacked: 'title' },
            { id: 'status', header: 'Estado', sortable: true, cell: (r) => <StatusDot status={r.status} /> },
            { id: 'vlan', header: 'VLAN', sortable: true, align: 'end' },
            { id: 'speed', header: 'Velocidad' },
            { id: 'mac', header: 'MAC address', mono: true },
          ]}
        />
        <Button size="sm" variant="ghost" onClick={() => setEmptyDemo((v) => !v)}>{emptyDemo ? 'Ocultar' : 'Ver'} estado vacío</Button>
        {emptyDemo && <EmptyState icon="Inbox" title="Sin incidentes" description="Cuando aparezca una alerta la verás aquí." action={<Button>Crear incidente de práctica</Button>} />}
      </Section>

      <Section title="KeyValue">
        <KeyValue divided items={[
          { label: 'Hostname', value: 'sw-core-01', mono: true },
          { label: 'IP address', value: '192.168.10.2/24', mono: true },
          { label: 'Default gateway', value: '192.168.10.1', mono: true },
          { label: 'Uptime', value: '12 días 4 h' },
        ]} />
      </Section>
    </Stack>
  );
}
