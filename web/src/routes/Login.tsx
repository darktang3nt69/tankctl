import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Eye, EyeOff, Fish } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api } from '@/lib/api'

export function Login() {
  const qc = useQueryClient()
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState(false)
  const login = useMutation({ mutationFn: () => api.login('admin', password), onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }) })
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <Card className="w-full max-w-sm py-0">
        <CardContent className="flex flex-col gap-6 p-6">
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-lg bg-primary text-primary-foreground"><Fish className="size-6" aria-hidden /></span>
            <div><h1 className="font-mono text-xl font-semibold">TankCtl</h1><p className="text-sm text-muted-foreground">Sign in to your hub</p></div>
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
    </main>
  )
}
