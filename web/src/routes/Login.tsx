import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Eye, EyeOff, Fish } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Water } from '@/components/Water'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api } from '@/lib/api'

// signed out: the whole screen is the tank; a session that ran out keeps the page behind it
const Backdrop = ({ on, children }: { on: boolean; children: ReactNode }) => (on ? <Water relays={{ light: { on: true }, pump: { on: true } }} className="grid min-h-dvh place-items-center p-4">{children}</Water> : <>{children}</>)

export function Login({ expired = false }: { expired?: boolean }) {
  const Wrap = expired ? 'div' : 'main'
  const qc = useQueryClient()
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState(false)
  const login = useMutation({ mutationFn: () => api.login('admin', password), onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }) })
  return (
    <Wrap className={expired ? 'fixed inset-0 z-50 grid place-items-center bg-background/80 p-4 backdrop-blur-sm' : 'grid min-h-dvh'} {...(expired && { role: 'dialog', 'aria-modal': true, 'aria-label': 'Session ended' })}>
      <Backdrop on={!expired}>
      <Card className="enter w-full max-w-sm py-0">
        <CardContent className="flex flex-col gap-6 p-6">
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-lg bg-primary text-primary-foreground"><Fish className="size-6" aria-hidden /></span>
            <div><h1 className="font-mono text-xl font-semibold">TankCtl</h1><p className="text-sm text-muted-foreground">{expired ? 'Your session ended. Sign in to carry on; what you were doing is still here.' : 'Sign in to your hub'}</p></div>
          </div>
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); login.mutate() }}>
            <Label htmlFor="pw">Admin password</Label>
            <div className="relative">
              <Input id="pw" type={shown ? 'text' : 'password'} autoComplete="current-password" autoFocus className="h-11 pr-12" value={password} onChange={(e) => setPassword(e.target.value)}
                aria-invalid={login.isError} aria-describedby={login.isError ? 'pw-error' : undefined} />
              <Button type="button" variant="ghost" size="icon" className="absolute top-0 right-0" aria-label={shown ? 'Hide password' : 'Show password'} onClick={() => setShown(!shown)}>{shown ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}</Button>
            </div>
            {login.isError && <p id="pw-error" role="alert" className="text-sm text-destructive">{login.error.message}</p>}
            <Button size="lg" type="submit" disabled={!password || login.isPending}>{login.isPending ? 'Signing in…' : 'Sign in'}</Button>
          </form>
        </CardContent>
      </Card>
      </Backdrop>
    </Wrap>
  )
}
