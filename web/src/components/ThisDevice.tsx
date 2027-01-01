/** Turns this browser into a place alerts are sent to: Web Push, shown by the service worker (public/sw.js). */
import { useMutation } from '@tanstack/react-query'
import { BellRing } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'

const deviceName = (ua: string) => `TankCtl on ${/iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'this device'}`

async function subscribe() {
  if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked for this site. Allow them in the browser’s settings.')
  const [reg, { key }] = await Promise.all([navigator.serviceWorker.ready, api.pushKey()])
  const options = { userVisibleOnly: true, applicationServerKey: key }
  // a subscription made for an older key (the hub was restored) has to go first
  const sub = await reg.pushManager.subscribe(options).catch(async () => { await (await reg.pushManager.getSubscription())?.unsubscribe(); return reg.pushManager.subscribe(options) })
  const { endpoint, keys } = sub.toJSON()
  await api.addTarget({ kind: 'webpush', name: deviceName(navigator.userAgent), config: { endpoint, keys } }).catch((e) => { if (e.code !== 'exists') throw e })
}

export function ThisDevice({ onAdded }: { onAdded: () => void }) {
  const add = useMutation({ mutationFn: subscribe, onSuccess: () => { toast.success('Alerts will come to this device', { description: 'Send a test to check that they arrive.' }); onAdded() }, onError: (e) => toast.error(e.message) })
  if (!('PushManager' in window) || !('serviceWorker' in navigator)) return <p className="text-sm text-muted-foreground">This browser cannot receive alerts itself. On an iPhone, add TankCtl to the Home Screen first and open it from there.</p>
  return <Button size="lg" className="self-start" disabled={add.isPending} onClick={() => add.mutate()}><BellRing aria-hidden />Get alerts on this device</Button>
}
