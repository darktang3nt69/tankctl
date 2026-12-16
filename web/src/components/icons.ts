import { Flame, Lightbulb, Plug, Waves, Wind } from 'lucide-react'
import type { RelayKind } from '@/lib/present'

export const RELAY_ICON: Record<RelayKind, typeof Plug> = { light: Lightbulb, pump: Waves, air: Wind, heater: Flame, generic: Plug }
