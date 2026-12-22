import { Component, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'

/** Pages are fetched when first opened; this is what shows when that fails, or a page breaks. React needs a class for it. */
export class PageError extends Component<{ children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="flex flex-col items-start gap-3">
        <p>This page could not be opened. The hub may be out of reach, or it was updated since you opened the app.</p>
        <Button variant="outline" onClick={() => location.reload()}>Reload</Button>
      </div>
    )
  }
}
