import { AlertTriangle, CheckCircle2, Cpu, Fish, Info, NotebookPen, Power, Settings2, Timer, Wifi, Wrench } from 'lucide-react'

const BY_TYPE: Record<string, typeof Info> = {
  relay_changed: Power, override_started: Timer, override_ended: Timer, cutoff_rearmed: CheckCircle2, config_applied: Settings2,
  device_online: Wifi, wifi_connected: Wifi, address_changed: Wifi, boot: Cpu, fed: Fish, note: NotebookPen, maintenance_due: Wrench, feed_missed: Fish, alert_resolved: CheckCircle2,
}
/** A picture for an event, so a long list can be scanned without reading each line. */
export const eventIcon = (type: string, data: Record<string, unknown>) =>
  type === 'care_started' ? (data.kind === 'feed' ? Fish : Wrench) : type.startsWith('ota') ? Cpu : type.startsWith('cutoff_tripped') ? AlertTriangle : (Object.hasOwn(BY_TYPE, type) ? BY_TYPE[type] : Info)
