// The Web GUI half of dsh-card-notify. It polls the Host route opened by the
// card popup click and switches the main view to the reminder's Session.
window.__ModuleLoader__.load({
  id: 'dsh-card-notify',
  factory() {
    const POLL_MS = 800
    const OPEN_ROUTE = 'dsh-card-notify/open'

    return {
      inject: ['uiWorkspace'],
      apply(ctx) {
        let stopped = false
        let inFlight = false

        const poll = async () => {
          if (stopped || inFlight) return
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
          inFlight = true
          try {
            const response = await fetch(new URL(OPEN_ROUTE, document.baseURI), { cache: 'no-store' })
            if (!response.ok) return
            const type = response.headers.get('content-type') || ''
            if (!type.toLowerCase().includes('application/json')) return
            const payload = await response.json()
            const sessionId = payload && typeof payload.sessionId === 'string' ? payload.sessionId.trim() : ''
            if (sessionId === '' || stopped) return
            ctx.uiWorkspace.openSession(sessionId)
          } catch {
            // The Host route is unavailable until the host half is active.
          } finally {
            inFlight = false
          }
        }

        ctx.effect(() => {
          const timer = setInterval(() => { void poll() }, POLL_MS)
          void poll()
          return () => {
            stopped = true
            clearInterval(timer)
          }
        }, 'dsh-card-notify: pending session-open poll')
      },
    }
  },
})
